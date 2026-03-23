const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/Leaves");
const employeePoolPromise = require("../models/Employee");
const { saveLog } = require("../utils/logs");
const { sendEmailNotification, getReportingManagerEmail } = require("../email/emailService");
const router = express.Router();

const getCreatedByName = (email) => {
  if (!email) return "N/A";
  return email.split("@")[0];
};

// Apply Leave
router.post("/apply", async (req, res) => {
  try {
    const { userEmail, leaveType, fromDate, toDate, reason, createdBy } = req.body;
    const effectiveCreatedBy = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(effectiveCreatedBy);

    if (!userEmail || !leaveType || !fromDate || !toDate || !reason) {
      return res.status(400).json({ message: "All fields are required" });
    }

    const pool = await poolPromise;

    // Check available leave balance
    const balanceQuery = `
      SELECT COUNT(*) as used, leaveType
      FROM Leaves
      WHERE userEmail = @userEmail AND status = 'Approved' AND leaveType = @leaveType
      GROUP BY leaveType
    `;
    const balanceResult = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("leaveType", sql.NVarChar, leaveType)
      .query(balanceQuery);
    const usedLeaves = balanceResult.recordset[0]?.used || 0;
    const maxLeaves = { CL: 10, EL: 15, WO: 5 }[leaveType] || 0;
    const daysRequested = Math.ceil((new Date(toDate) - new Date(fromDate)) / (1000 * 60 * 60 * 24)) + 1;
    if (usedLeaves + daysRequested > maxLeaves) {
      return res.status(400).json({ message: `Not enough ${leaveType} leaves available. Remaining: ${maxLeaves - usedLeaves}` });
    }

    // Insert leave request
    const result = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("leaveType", sql.NVarChar, leaveType)
      .input("fromDate", sql.Date, fromDate)
      .input("toDate", sql.Date, toDate)
      .input("reason", sql.NVarChar, reason)
      .input("createdBy", sql.NVarChar, effectiveCreatedBy)
      .query(`
        INSERT INTO Leaves (userEmail, leaveType, fromDate, toDate, reason, createdBy)
        OUTPUT INSERTED.id, INSERTED.LeaveId
        VALUES (@userEmail, @leaveType, @fromDate, @toDate, @reason, @createdBy)
      `);

    const { id, LeaveId } = result.recordset[0];

    // Notify reporting manager
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, employeePoolPromise);
    const to = reportingManagerEmail || "pragya@pragyavani.com";
    const cc = ["pragya@pragyavani.com", "manoj@pragyavani.com", "salman@pragyavani.com"];
    await sendEmailNotification(
      to,
      cc,
      `New Leave Request: ${LeaveId}`,
      `A new leave request has been submitted by ${userEmail} for ${daysRequested} day(s) of ${leaveType} from ${fromDate} to ${toDate}. Reason: ${reason}. Please approve or reject it.`
    );

    await saveLog(req, "LEAVE_APPLIED", "Leave", {
      leaveId: id,
      LeaveId,
      userEmail,
    });

    res.status(201).json({
      message: "Leave request submitted successfully",
      data: { id, LeaveId, userEmail, leaveType, fromDate, toDate, status: "Pending", createdBy: createdByName },
    });
  } catch (error) {
    await saveLog(req, "LEAVE_APPLY_FAILED", "Leave", {
      userEmail: req.body.userEmail,
      error: error.message,
    });
    console.error("Apply Leave Error:", error);
    res.status(500).json({ message: "Failed to apply leave", error: error.message });
  }
});

// Approve/Reject Leave
router.post("/updateStatus/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { status, approvedBy } = req.body;
    const effectiveApprovedBy = approvedBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const approvedByName = getCreatedByName(effectiveApprovedBy);

    if (!["Approved", "Rejected"].includes(status)) {
      return res.status(400).json({ message: "Status must be Approved or Rejected" });
    }

    const pool = await poolPromise;

    // Fetch leave request
    const leaveResult = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT userEmail, leaveType, fromDate, toDate, status FROM Leaves WHERE id = @id");

    if (leaveResult.recordset.length === 0) {
      return res.status(404).json({ message: "Leave request not found" });
    }

    const { userEmail, leaveType, fromDate, toDate } = leaveResult.recordset[0];
    if (leaveResult.recordset[0].status !== "Pending") {
      return res.status(400).json({ message: "Only pending requests can be updated" });
    }

    // Update status
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("status", sql.NVarChar, status)
      .input("approvedBy", sql.NVarChar, effectiveApprovedBy)
      .input("approvedAt", sql.DateTime, new Date())
      .query(`
        UPDATE Leaves
        SET status = @status, approvedBy = @approvedBy, approvedAt = @approvedAt
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ message: "Failed to update leave status" });
    }

    // Notify user
    const to = userEmail;
    const cc = ["pragya@pragyavani.com", "manoj@pragyavani.com", "salman@pragyavani.com"];
    const daysRequested = Math.ceil((new Date(toDate) - new Date(fromDate)) / (1000 * 60 * 60 * 24)) + 1;
    await sendEmailNotification(
      to,
      cc,
      `Leave Request ${status}: ${id}`,
      `Your leave request for ${daysRequested} day(s) of ${leaveType} from ${fromDate} to ${toDate} has been ${status.toLowerCase()} by ${approvedByName}.`
    );

    await saveLog(req, "LEAVE_STATUS_UPDATED", "Leave", {
      leaveId: id,
      userEmail,
      status,
    });

    res.status(200).json({ message: `Leave request ${status.toLowerCase()} successfully`, data: { id, status, approvedBy: approvedByName } });
  } catch (error) {
    await saveLog(req, "LEAVE_STATUS_UPDATE_FAILED", "Leave", {
      leaveId: req.params.id,
      error: error.message,
    });
    console.error("Update Leave Status Error:", error);
    res.status(500).json({ message: "Failed to update leave status", error: error.message });
  }
});


router.get("/requestedleave", async (req, res) => {
  try {
    const loggedInEmail = req.headers["user-email"] || "unknown@pragyavani.com";
    const pool = await poolPromise;
    let query = `
      SELECT id, LeaveId, userEmail, leaveType, fromDate, toDate, reason, status, createdBy, createdAt, approvedBy, approvedAt
      FROM Leaves
      WHERE status = 'Pending'
    `;

    // If not manoj@pragyavani.com, filter by user's own requests or their subordinates
    if (loggedInEmail !== "manoj@pragyavani.com" && loggedInEmail !== "salman@pragyavani.com") {
      const employeePool = await employeePoolPromise;
      const employeeResult = await employeePool
        .request()
        .input("email", sql.NVarChar, loggedInEmail)
        .query(`
          SELECT name
          FROM employees
          WHERE email = @email AND isActive = 1
        `);
      const loggedInEmployeeName = employeeResult.recordset[0]?.name || "";
      const subordinates = await employeePool
        .request()
        .query(`
          SELECT email
          FROM employees
          WHERE reportingManager = '${loggedInEmployeeName}' AND isActive = 1
        `);
      const subordinateEmails = subordinates.recordset.map(r => r.email);
      query += ` AND (userEmail = '${loggedInEmail}' OR userEmail IN ('${subordinateEmails.join("','")}'))`;
    }

    const result = await pool.request().query(query);
    const data = result.recordset || [];

    await saveLog(req, "FETCH_REQUESTED_LEAVES", "Leave", {
      recordCount: data.length,
      userEmail: loggedInEmail,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_REQUESTED_LEAVES_FAILED", "Leave", {
      error: error.message,
      userEmail: req.headers["user-email"] || "unknown@pragyavani.com",
    });
    console.error("Get Requested Leaves Error:", error);
    res.status(500).json({ message: "Failed to fetch requested leaves", error: error.message });
  }
});

// Existing /updateStatus/:id route
router.post("/updateStatus/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { status, approvedBy } = req.body;
    const effectiveApprovedBy = approvedBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const approvedByName = getCreatedByName(effectiveApprovedBy);

    if (!["Approved", "Rejected"].includes(status)) {
      return res.status(400).json({ message: "Status must be Approved or Rejected" });
    }

    const pool = await poolPromise;

    // Fetch leave request
    const leaveResult = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT userEmail, leaveType, fromDate, toDate, status FROM Leaves WHERE id = @id");

    if (leaveResult.recordset.length === 0) {
      return res.status(404).json({ message: "Leave request not found" });
    }

    const { userEmail, leaveType, fromDate, toDate } = leaveResult.recordset[0];
    if (leaveResult.recordset[0].status !== "Pending") {
      return res.status(400).json({ message: "Only pending requests can be updated" });
    }

    // Update status
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("status", sql.NVarChar, status)
      .input("approvedBy", sql.NVarChar, effectiveApprovedBy)
      .input("approvedAt", sql.DateTime, new Date())
      .query(`
        UPDATE Leaves
        SET status = @status, approvedBy = @approvedBy, approvedAt = @approvedAt
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ message: "Failed to update leave status" });
    }

    // Notify user
    const to = userEmail;
    const cc = ["pragya@pragyavani.com", "manoj@pragyavani.com", "salman@pragyavani.com"];
    const daysRequested = Math.ceil((new Date(toDate) - new Date(fromDate)) / (1000 * 60 * 60 * 24)) + 1;
    await sendEmailNotification(
      to,
      cc,
      `Leave Request ${status}: ${id}`,
      `Your leave request for ${daysRequested} day(s) of ${leaveType} from ${fromDate} to ${toDate} has been ${status.toLowerCase()} by ${approvedByName}.`
    );

    await saveLog(req, "LEAVE_STATUS_UPDATED", "Leave", {
      leaveId: id,
      userEmail,
      status,
    });

    res.status(200).json({ message: `Leave request ${status.toLowerCase()} successfully`, data: { id, status, approvedBy: approvedByName } });
  } catch (error) {
    await saveLog(req, "LEAVE_STATUS_UPDATE_FAILED", "Leave", {
      leaveId: req.params.id,
      error: error.message,
    });
    console.error("Update Leave Status Error:", error);
    res.status(500).json({ message: "Failed to update leave status", error: error.message });
  }
});

// Get all leaves
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM Leaves");
    const data = result.recordset || [];

    await saveLog(req, "FETCH_ALL_LEAVES", "Leave", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_LEAVES_FAILED", "Leave", {
      error: error.message,
    });
    console.error("Get All Leaves Error:", error);
    res.status(500).json({ message: "Failed to fetch leaves", error: error.message });
  }
});

module.exports = router;