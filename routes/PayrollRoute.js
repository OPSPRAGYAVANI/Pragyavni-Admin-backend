const express = require("express");
const sql = require("mssql");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const poolPromise = require("../models/Payroll");
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");
const router = express.Router();

/**
 * Ensure upload directory exists
 */
const UPLOAD_ROOT = path.join(__dirname, "..", "Uploads", "payroll");
try {
  if (!fs.existsSync(UPLOAD_ROOT)) {
    fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
    console.log("Created upload directory:", UPLOAD_ROOT);
  }
} catch (err) {
  console.error("Failed ensuring upload dir", err);
}

/**
 * Multer storage for payroll attachments
 */
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_ROOT),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (req, file, cb) => {
    const fileTypes = /jpeg|jpg|png|pdf/;
    const extname = fileTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = fileTypes.test(file.mimetype);
    if (extname && mimetype) {
      cb(null, true);
    } else {
      cb(new Error("Only images (jpeg, jpg, png) and PDFs are allowed"));
    }
  },
});

/**
 * Multer wrapper to return 4xx on upload problems
 */
function multerFieldsSafe(fields) {
  return (req, res, next) => {
    const fn = upload.fields(fields);
    fn(req, res, (err) => {
      if (err) {
        console.error("Multer error:", err);
        if (err instanceof multer.MulterError) {
          return res.status(400).json({ Success: false, Message: err.message });
        }
        return res.status(400).json({ Success: false, Message: err.message || "File upload error" });
      }
      next();
    });
  };
}

/**
 * Utility to convert absolute path to relative path
 */
const toRelativePath = (absolutePath) => {
  if (!absolutePath) return null;
  const relativePath = path
    .relative(path.join(__dirname, ".."), absolutePath)
    .replace(/\\/g, "/");
  return `/${relativePath}`;
};

/**
 * Function to extract name from email
 */
const getCreatedByName = (email) => {
  if (!email) return "N/A";
  return email.split("@")[0];
};

/**
 * Function to fetch reporting manager's email
 */
const getReportingManagerEmail = async (userEmail, pool) => {
  try {
    const result = await pool
      .request()
      .input("email", sql.NVarChar, userEmail)
      .query(`
        SELECT reportingManager
        FROM employeeData
        WHERE email = @email
      `);

    if (result.recordset.length === 0) {
      console.warn(`No employee found for email: ${userEmail}`);
      return null;
    }

    const reportingManagerName = result.recordset[0].reportingManager;
    if (!reportingManagerName) {
      console.warn(`No reporting manager for ${userEmail}`);
      return null;
    }

    const managerResult = await pool
      .request()
      .input("name", sql.NVarChar, reportingManagerName)
      .query(`
        SELECT email
        FROM employeeData
        WHERE fullName = @name
      `);

    if (managerResult.recordset.length === 0) {
      console.warn(`No employee found for reporting manager: ${reportingManagerName}`);
      return null;
    }

    return managerResult.recordset[0].email;
  } catch (error) {
    console.error("Error fetching reporting manager:", error);
    return null;
  }
};

// Add payroll
router.post(
  "/addPayroll",
  multerFieldsSafe([{ name: "attachments", maxCount: 10 }]),
  async (req, res) => {
    try {
      const {
        employeeId,
        employeeName,
        department,
        month,
        basic,
        hra,
        allowances,
        deductions,
        pf,
        esi,
        tds,
        bankName,
        accountNo,
        ifsc,
        paymentDate,
        status,
        note,
        email,
        daysWorked,
        panNumber,
        createdBy,
      } = req.body;

      const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
      const createdByName = getCreatedByName(userEmail);

      // Validation
      if (!employeeId || !employeeName || !month || !basic || !status) {
        return res.status(400).json({ message: "Please fill all required fields (employeeId, employeeName, month, basic, status)" });
      }

      // Validate PAN number format (e.g., AAAAA9999A)
      if (panNumber && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panNumber)) {
        return res.status(400).json({ message: "Invalid PAN number format. Must be 10 characters (e.g., AAAAA9999A)" });
      }

      // Convert attachments to relative paths
      const attachments = req.files?.["attachments"]
        ? req.files["attachments"].map((file) => toRelativePath(file.path))
        : [];

      const pool = await poolPromise;
      const result = await pool
        .request()
        .input("id", sql.BigInt, req.body.id || Date.now())
        .input("employeeId", sql.NVarChar, employeeId)
        .input("employeeName", sql.NVarChar, employeeName)
        .input("department", sql.NVarChar, department || null)
        .input("month", sql.NVarChar, month)
        .input("basic", sql.Decimal(18, 2), basic)
        .input("hra", sql.Decimal(18, 2), hra || null)
        .input("allowances", sql.Decimal(18, 2), allowances || null)
        .input("deductions", sql.Decimal(18, 2), deductions || null)
        .input("pf", sql.Decimal(18, 2), pf || null)
        .input("esi", sql.Decimal(18, 2), esi || null)
        .input("tds", sql.Decimal(18, 2), tds || null)
        .input("bankName", sql.NVarChar, bankName || null)
        .input("accountNo", sql.NVarChar, accountNo || null)
        .input("ifsc", sql.NVarChar, ifsc || null)
        .input("paymentDate", sql.NVarChar, paymentDate || null)
        .input("attachments", sql.NVarChar(sql.MAX), JSON.stringify(attachments))
        .input("status", sql.NVarChar, status)
        .input("note", sql.NVarChar(sql.MAX), note || null)
        .input("email", sql.NVarChar, email || null)
        .input("daysWorked", sql.Int, daysWorked || null)
        .input("panNumber", sql.NVarChar, panNumber || null)
        .input("createdBy", sql.NVarChar, userEmail)
        .query(`
          INSERT INTO payroll (
            id, employeeId, employeeName, department, month, basic, hra, allowances, deductions, pf, esi, tds,
            bankName, accountNo, ifsc, paymentDate, attachments, status, note, email, daysWorked, panNumber, createdBy
          )
          OUTPUT INSERTED.id
          VALUES (
            @id, @employeeId, @employeeName, @department, @month, @basic, @hra, @allowances, @deductions, @pf, @esi, @tds,
            @bankName, @accountNo, @ifsc, @paymentDate, @attachments, @status, @note, @email, @daysWorked, @panNumber, @createdBy
          )
        `);

      const payrollId = result.recordset[0].id;

      // Log the create action
      await saveLog(req, "CREATE_PAYROLL", "Payroll", {
        payrollId,
        employeeId,
        employeeName,
        month,
        panNumber,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail;
      const cc = reportingManagerEmail ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"] : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

      // Email notification
      const subject = `New Payroll Added: ${employeeName} for ${month} by ${createdByName}`;
      const description = `New Payroll Added: ${employeeName}\nCreated By: ${createdByName || "N/A"}\nPayroll ID: ${payrollId}\nMonth: ${month}\nPAN Number: ${panNumber || "N/A"}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(201).json({
        message: "Payroll added successfully",
        data: {
          id: payrollId,
          createdBy: userEmail,
          ...req.body,
          attachments,
        },
      });
    } catch (error) {
      // Log the failed create action
      await saveLog(req, "CREATE_PAYROLL_FAILED", "Payroll", {
        employeeId: req.body.employeeId,
        employeeName: req.body.employeeName,
        month: req.body.month,
        panNumber: req.body.panNumber,
        error: error.message,
      });
      console.error("Add Payroll Error:", error);
      res.status(500).json({ message: "Failed to add payroll", error: error.message });
    }
  }
);

// Update payroll
router.post(
  "/updatePayroll",
  multerFieldsSafe([{ name: "attachments", maxCount: 10 }]),
  async (req, res) => {
    try {
      const {
        id,
        employeeId,
        employeeName,
        department,
        month,
        basic,
        hra,
        allowances,
        deductions,
        pf,
        esi,
        tds,
        bankName,
        accountNo,
        ifsc,
        paymentDate,
        status,
        note,
        email,
        daysWorked,
        panNumber,
        createdBy,
      } = req.body;

      if (!id) {
        return res.status(400).json({ message: "Payroll ID is required for update" });
      }

      // Validate PAN number format (e.g., AAAAA9999A)
      if (panNumber && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panNumber)) {
        return res.status(400).json({ message: "Invalid PAN number format. Must be 10 characters (e.g., AAAAA9999A)" });
      }

      const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
      const createdByName = getCreatedByName(userEmail);

      // Fetch existing payroll record to preserve attachments if none uploaded
      const pool = await poolPromise;
      const existingResult = await pool
        .request()
        .input("id", sql.BigInt, id)
        .query("SELECT attachments FROM payroll WHERE id = @id");

      if (existingResult.recordset.length === 0) {
        await saveLog(req, "UPDATE_PAYROLL", "Payroll", {
          payrollId: id,
          found: false,
        });
        return res.status(404).json({ message: "Payroll not found" });
      }

      const existingAttachments = existingResult.recordset[0].attachments
        ? JSON.parse(existingResult.recordset[0].attachments)
        : [];

      // Use new attachments if uploaded, otherwise keep existing
      const attachments = req.files?.["attachments"]
        ? req.files["attachments"].map((file) => toRelativePath(file.path))
        : existingAttachments;

      const result = await pool
        .request()
        .input("id", sql.BigInt, id)
        .input("employeeId", sql.NVarChar, employeeId)
        .input("employeeName", sql.NVarChar, employeeName)
        .input("department", sql.NVarChar, department || null)
        .input("month", sql.NVarChar, month)
        .input("basic", sql.Decimal(18, 2), basic)
        .input("hra", sql.Decimal(18, 2), hra || null)
        .input("allowances", sql.Decimal(18, 2), allowances || null)
        .input("deductions", sql.Decimal(18, 2), deductions || null)
        .input("pf", sql.Decimal(18, 2), pf || null)
        .input("esi", sql.Decimal(18, 2), esi || null)
        .input("tds", sql.Decimal(18, 2), tds || null)
        .input("bankName", sql.NVarChar, bankName || null)
        .input("accountNo", sql.NVarChar, accountNo || null)
        .input("ifsc", sql.NVarChar, ifsc || null)
        .input("paymentDate", sql.NVarChar, paymentDate || null)
        .input("attachments", sql.NVarChar(sql.MAX), JSON.stringify(attachments))
        .input("status", sql.NVarChar, status)
        .input("note", sql.NVarChar(sql.MAX), note || null)
        .input("email", sql.NVarChar, email || null)
        .input("daysWorked", sql.Int, daysWorked || null)
        .input("panNumber", sql.NVarChar, panNumber || null)
        .input("createdBy", sql.NVarChar, userEmail)
        .query(`
          UPDATE payroll
          SET employeeId = @employeeId, employeeName = @employeeName, department = @department, month = @month,
              basic = @basic, hra = @hra, allowances = @allowances, deductions = @deductions, pf = @pf, esi = @esi, tds = @tds,
              bankName = @bankName, accountNo = @accountNo, ifsc = @ifsc, paymentDate = @paymentDate, attachments = @attachments,
              status = @status, note = @note, email = @email, daysWorked = @daysWorked, panNumber = @panNumber, createdBy = @createdBy
          WHERE id = @id;
          SELECT * FROM payroll WHERE id = @id
        `);

      if (result.recordset.length === 0) {
        await saveLog(req, "UPDATE_PAYROLL", "Payroll", {
          payrollId: id,
          found: false,
        });
        return res.status(404).json({ message: "Payroll not found" });
      }

      // Log the update action
      await saveLog(req, "UPDATE_PAYROLL", "Payroll", {
        payrollId: id,
        employeeId,
        employeeName,
        month,
        panNumber,
        found: true,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail;
      const cc = reportingManagerEmail ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"] : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

      // Email notification
      const subject = `Payroll Updated: ${employeeName} for ${month} by ${createdByName}`;
      const description = `Payroll Updated: ${employeeName}\nUpdated By: ${createdByName || "N/A"}\nPayroll ID: ${id}\nMonth: ${month}\nPAN Number: ${panNumber || "N/A"}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(200).json({
        message: "Payroll updated successfully",
        data: result.recordset[0],
      });
    } catch (error) {
      // Log the failed update action
      await saveLog(req, "UPDATE_PAYROLL_FAILED", "Payroll", {
        payrollId: req.body.id,
        employeeId: req.body.employeeId,
        employeeName: req.body.employeeName,
        month: req.body.month,
        panNumber: req.body.panNumber,
        error: error.message,
      });
      console.error("Update Payroll Error:", error);
      res.status(500).json({ message: "Failed to update payroll", error: error.message });
    }
  }
);

// Get all payroll records
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM payroll");
    const data = result.recordset.map((row) => ({
      ...row,
      attachments: row.attachments ? JSON.parse(row.attachments) : [],
    }));

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_PAYROLL", "Payroll", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_PAYROLL_FAILED", "Payroll", {
      error: error.message,
    });
    console.error("Get All Payroll Error:", error);
    res.status(500).json({ message: "Failed to fetch payroll records", error: error.message });
  }
});

// Get payroll by employeeId
router.get("/payroll/:employeeId", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("employeeId", sql.NVarChar, req.params.employeeId)
      .query("SELECT * FROM payroll WHERE employeeId = @employeeId");

    const data = result.recordset.map((row) => ({
      ...row,
      attachments: row.attachments ? JSON.parse(row.attachments) : [],
    }));

    if (data.length === 0) {
      await saveLog(req, "FETCH_PAYROLL_BY_EMPLOYEEID", "Payroll", {
        employeeId: req.params.employeeId,
        found: false,
      });
      return res.status(404).json({ message: "No payroll records found for this employeeId" });
    }

    // Log the fetch action
    await saveLog(req, "FETCH_PAYROLL_BY_EMPLOYEEID", "Payroll", {
      employeeId: req.params.employeeId,
      recordCount: data.length,
      found: true,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_PAYROLL_BY_EMPLOYEEID_FAILED", "Payroll", {
      employeeId: req.params.employeeId,
      error: error.message,
    });
    console.error("Get Payroll by EmployeeId Error:", error);
    res.status(500).json({ message: "Failed to fetch payroll records", error: error.message });
  }
});

// Delete payroll
router.post("/deletePayroll", async (req, res) => {
  try {
    const { id, createdBy } = req.body;

    if (!id) {
      return res.status(400).json({ message: "Payroll ID is required" });
    }

    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch payroll details before deletion
    const payrollResult = await pool
      .request()
      .input("id", sql.BigInt, id)
      .query("SELECT employeeId, employeeName, month, panNumber FROM payroll WHERE id = @id");

    if (payrollResult.recordset.length === 0) {
      await saveLog(req, "DELETE_PAYROLL", "Payroll", {
        payrollId: id,
        found: false,
      });
      return res.status(404).json({ message: "Payroll not found" });
    }

    const { employeeId, employeeName, month, panNumber } = payrollResult.recordset[0];

    // Perform deletion
    const result = await pool.request().input("id", sql.BigInt, id).query("DELETE FROM payroll WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_PAYROLL", "Payroll", {
        payrollId: id,
        found: false,
      });
      return res.status(404).json({ message: "Payroll not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_PAYROLL", "Payroll", {
      payrollId: id,
      employeeId,
      employeeName,
      month,
      panNumber,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"] : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

    // Email notification
    const subject = `Payroll Deleted: ${employeeName} for ${month} by ${createdByName}`;
    const description = `Payroll Deleted: ${employeeName}\nDeleted By: ${createdByName || "N/A"}\nPayroll ID: ${id}\nMonth: ${month}\nPAN Number: ${panNumber || "N/A"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Payroll deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_PAYROLL_FAILED", "Payroll", {
      payrollId: req.body.id,
      error: error.message,
    });
    console.error("Delete Payroll Error:", error);
    res.status(500).json({ message: "Failed to delete payroll", error: error.message });
  }
});

module.exports = router;