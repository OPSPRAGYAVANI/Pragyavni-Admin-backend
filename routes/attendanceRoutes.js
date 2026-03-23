const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/Attendance");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0]; // Extracts name before '@' symbol
};

// Calculate work hours between check-in and check-out
const calculateWorkHours = (checkInTime, checkOutTime) => {
  if (!checkInTime || !checkOutTime) return null;
  const checkIn = new Date(checkInTime);
  const checkOut = new Date(checkOutTime);
  const diffMs = checkOut - checkIn;
  return (diffMs / (1000 * 60 * 60)).toFixed(2); // Convert milliseconds to hours, rounded to 2 decimals
};

// Submit check-in
router.post("/checkin", async (req, res) => {
  try {
    const { employeeId, employeeName } = req.body;
    const userEmail = req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!employeeId || !employeeName) {
      return res.status(400).json({ message: "Employee ID and Name are required" });
    }

    const pool = await poolPromise;
    const checkInTime = new Date();

    const result = await pool
      .request()
      .input("EmployeeId", sql.NVarChar, employeeId)
      .input("EmployeeName", sql.NVarChar, employeeName)
      .input("CheckInTime", sql.DateTimeOffset, checkInTime)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO attendance (EmployeeId, EmployeeName, CheckInTime, CreatedBy)
        OUTPUT INSERTED.id
        VALUES (@EmployeeId, @EmployeeName, @CheckInTime, @CreatedBy)
      `);

    const attendanceId = result.recordset[0].id;

    // Log the check-in action
    await saveLog(req, "CHECKIN", "Attendance", {
      attendanceId,
      employeeId,
      employeeName,
      checkInTime: checkInTime.toISOString(),
    });

    // Email notification
    const subject = `Check-In Recorded: ${employeeName}`;
    const description = `Employee: ${employeeName}\nCheck-In Time: ${checkInTime.toLocaleString()}\nCreated By: ${createdByName}`;
    await sendEmailNotification(userEmail, null, subject, description, ['pragya@pragyavani.com', 'manoj@pragyavani.com']);

    res.status(201).json({
      message: "Check-in recorded successfully",
      data: { id: attendanceId, employeeId, employeeName, checkInTime },
    });
  } catch (error) {
    // Log the failed check-in action
    await saveLog(req, "CHECKIN_FAILED", "Attendance", {
      employeeId: req.body.employeeId,
      employeeName: req.body.employeeName,
      error: error.message,
    });
    console.error("Check-In Error:", error);
    res.status(500).json({ message: "Failed to record check-in", error: error.message });
  }
});

// Submit check-out
router.post("/checkout", async (req, res) => {
  try {
    const { employeeId } = req.body;
    const userEmail = req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!employeeId) {
      return res.status(400).json({ message: "Employee ID is required" });
    }

    const pool = await poolPromise;
    const checkOutTime = new Date();

    // Find the latest check-in record for the employee without a check-out time
    const latestRecord = await pool
      .request()
      .input("EmployeeId", sql.NVarChar, employeeId)
      .query(`
        SELECT TOP 1 * FROM attendance 
        WHERE EmployeeId = @EmployeeId AND CheckOutTime IS NULL
        ORDER BY CheckInTime DESC
      `);

    if (!latestRecord.recordset || latestRecord.recordset.length === 0) {
      await saveLog(req, "CHECKOUT", "Attendance", {
        employeeId,
        found: false,
      });
      return res.status(404).json({ message: "No active check-in found for this employee" });
    }

    const record = latestRecord.recordset[0];
    const workHours = calculateWorkHours(record.CheckInTime, checkOutTime);

    // Update the record with check-out time and work hours
    const result = await pool
      .request()
      .input("id", sql.Int, record.id)
      .input("CheckOutTime", sql.DateTimeOffset, checkOutTime)
      .input("WorkHours", sql.Float, workHours)
      .query(`
        UPDATE attendance 
        SET CheckOutTime = @CheckOutTime, WorkHours = @WorkHours
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "CHECKOUT", "Attendance", {
        attendanceId: record.id,
        employeeId,
        found: false,
      });
      return res.status(404).json({ message: "Failed to update check-out" });
    }

    // Log the check-out action
    await saveLog(req, "CHECKOUT", "Attendance", {
      attendanceId: record.id,
      employeeId,
      employeeName: record.EmployeeName,
      checkOutTime: checkOutTime.toISOString(),
      workHours,
      found: true,
    });

    // Email notification
    const subject = `Check-Out Recorded: ${record.EmployeeName}`;
    const description = `Employee: ${record.EmployeeName}\nCheck-Out Time: ${checkOutTime.toLocaleString()}\nWork Hours: ${workHours}\nCreated By: ${createdByName}`;
    await sendEmailNotification(userEmail, null, subject, description, ['pragya@pragyavani.com', 'manoj@pragyavani.com']);

    res.status(200).json({
      message: "Check-out recorded successfully",
      data: { employeeId, checkOutTime, workHours },
    });
  } catch (error) {
    // Log the failed check-out action
    await saveLog(req, "CHECKOUT_FAILED", "Attendance", {
      employeeId: req.body.employeeId,
      error: error.message,
    });
    console.error("Check-Out Error:", error);
    res.status(500).json({ message: "Failed to record check-out", error: error.message });
  }
});

// Get attendance records
router.get("/get", async (req, res) => {
  try {
    const { userEmail } = req.query;
    if (!userEmail) {
      return res.status(400).json({ message: "User email is required" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        SELECT * FROM attendance 
        WHERE CreatedBy = @CreatedBy
        ORDER BY CreatedAt DESC
      `);

    const attendance = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ATTENDANCE", "Attendance", {
      userEmail,
      recordCount: attendance.length,
    });

    res.status(200).json({ attendance });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ATTENDANCE_FAILED", "Attendance", {
      userEmail: req.query.userEmail,
      error: error.message,
    });
    console.error("Get Attendance Error:", error);
    res.status(500).json({ message: "Failed to fetch attendance records", error: error.message });
  }
});

// Get all attendance records
router.get("/getall", async (req, res) => {
  try {
    const userEmail = req.headers['user-email'] || 'unknown@pragyavani.com';
    
    const pool = await poolPromise;
    const result = await pool
      .request()
      .query(`
        SELECT * FROM attendance 
        ORDER BY CreatedAt DESC
      `);

    const attendance = result.recordset || [];

    // Log the fetch all action
    await saveLog(req, "FETCH_ALL_ATTENDANCE", "Attendance", {
      userEmail,
      recordCount: attendance.length,
    });

    res.status(200).json({ attendance });
  } catch (error) {
    // Log the failed fetch all action
    await saveLog(req, "FETCH_ALL_ATTENDANCE_FAILED", "Attendance", {
      userEmail: req.headers['user-email'] || 'unknown@pragyavani.com',
      error: error.message,
    });
    console.error("Get All Attendance Error:", error);
    res.status(500).json({ message: "Failed to fetch all attendance records", error: error.message });
  }
});

module.exports = router;