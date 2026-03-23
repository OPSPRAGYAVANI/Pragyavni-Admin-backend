const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/Attendences");
const employeePoolPromise = require("../models/Employee");
const router = express.Router();
const { saveLog } = require("../utils/logs");
const { sendEmailNotification, getReportingManagerEmail } = require("../email/emailService");
const cron = require("node-cron");

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0];
};

// Schedule daily reminder at 11 AM
cron.schedule('0 11 * * *', async () => {
  try {
    console.log('Running daily check-in reminder at 11 AM');
    const pool = await poolPromise;
    const employeePool = await employeePoolPromise;
    
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD

    // Get all active employees
    const activeEmployees = await employeePool
      .request()
      .query(`
        SELECT email, name
        FROM employees
        WHERE isActive = 1
      `);

    // Get all check-ins for today
    const todayCheckIns = await pool
      .request()
      .input("today", sql.NVarChar, today)
      .query(`
        SELECT userEmail
        FROM Attendences
        WHERE CAST(checkInTime AS DATE) = @today
      `);

    const checkedInEmails = todayCheckIns.recordset.map(record => record.userEmail);
    
    // Find employees who haven't checked in
    const nonCheckedInEmployees = activeEmployees.recordset.filter(
      employee => !checkedInEmails.includes(employee.email)
    );

    // Send reminder emails
    for (const employee of nonCheckedInEmployees) {
      const reportingManagerEmail = await getReportingManagerEmail(employee.email, employeePool);
      const to = employee.email;
      const cc = reportingManagerEmail ? [reportingManagerEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com', 'salman@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com', 'salman@pragyavani.com'];
      
      const subject = `Attendance Reminder: Action Required`;
      const description = `Dear ${employee.name},\n\nYou have been marked absent for today as your attendance was not recorded by 11:00 AM.\nIf you are facing any issue or there is a valid reason for the delay, please inform your reporting manager immediately.`;
      
      await sendEmailNotification(to, cc, subject, description);
      
      // Log the reminder
      await saveLog({}, "CHECKIN_REMINDER_SENT", "Attendence", {
        userEmail: employee.email,
        name: employee.name,
        timestamp: new Date().toISOString()
      });
    }

    console.log(`Sent reminders to ${nonCheckedInEmployees.length} employees`);
  } catch (error) {
    console.error("Error in check-in reminder:", error);
    await saveLog({}, "CHECKIN_REMINDER_FAILED", "Attendence", {
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
}, {
  scheduled: true,
  timezone: "Asia/Kolkata"
});

// Check-in endpoint
router.post("/checkin", async (req, res) => {
  try {
    const { userEmail, createdBy, checkinLocationLat, checkinLocationLong, checkinFace } = req.body;
    const effectiveCreatedBy = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(effectiveCreatedBy);

    console.log('Check-in request body:', req.body); // Log incoming data

    if (!userEmail) {
      return res.status(400).json({ message: "User email is required" });
    }

    const pool = await poolPromise;

    // Check if there's an open check-in for today
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    const existingCheckIn = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("today", sql.NVarChar, today)
      .query(`
        SELECT id, AttendenceId
        FROM Attendences
        WHERE userEmail = @userEmail
          AND CAST(checkInTime AS DATE) = @today
          AND checkOutTime IS NULL
      `);

    if (existingCheckIn.recordset.length > 0) {
      await saveLog(req, "CHECKIN_ATTENDENCE_FAILED", "Attendence", {
        userEmail,
        error: "Already checked in today",
      });
      return res.status(400).json({ message: "Already checked in today", data: existingCheckIn.recordset[0] });
    }

    // Insert new check-in record
    const result = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("checkInTime", sql.DateTime, new Date())
      .input("checkinLocationLat", sql.Float, checkinLocationLat || null)
      .input("checkinLocationLong", sql.Float, checkinLocationLong || null)
      .input("checkinFace", sql.NVarChar(sql.MAX), checkinFace || null)
      .input("createdBy", sql.NVarChar, effectiveCreatedBy)
      .query(`
        INSERT INTO Attendences (userEmail, checkInTime, checkinLocationLat, checkinLocationLong, checkinFace, createdBy)
        OUTPUT INSERTED.id, INSERTED.AttendenceId, INSERTED.checkinLocationLat, INSERTED.checkinLocationLong, INSERTED.checkinFace
        VALUES (@userEmail, @checkInTime, @checkinLocationLat, @checkinLocationLong, @checkinFace, @createdBy)
      `);

    const { id, AttendenceId, checkinLocationLat: insertedLat, checkinLocationLong: insertedLong, checkinFace: insertedFace } = result.recordset[0];
    console.log('Inserted check-in record:', { id, AttendenceId, insertedLat, insertedLong, insertedFace });

    // Log the check-in action
    await saveLog(req, "CHECKIN_ATTENDENCE", "Attendence", {
      attendanceId: id,
      AttendenceId,
      userEmail,
      checkinLocationLat,
      checkinLocationLong,
      checkinFace: checkinFace ? 'Image received' : 'No image',
    });

    res.status(201).json({
      message: "Check-in successful",
      data: { 
        id, 
        AttendenceId, 
        userEmail, 
        checkInTime: new Date(), 
        checkinLocationLat, 
        checkinLocationLong, 
        checkinFace, 
        createdBy: createdByName 
      },
    });
  } catch (error) {
    await saveLog(req, "CHECKIN_ATTENDENCE_FAILED", "Attendence", {
      userEmail: req.body.userEmail,
      error: error.message,
    });
    console.error("Check-in Error:", error);
    res.status(500).json({ message: "Failed to check in", error: error.message });
  }
});

// Check-out endpoint
router.post("/checkout", async (req, res) => {
  try {
    const { userEmail, createdBy, checkoutLocationLat, checkoutLocationLong, checkoutFace } = req.body;
    const effectiveCreatedBy = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(effectiveCreatedBy);

    console.log('Check-out request body:', req.body); // Log incoming data

    if (!userEmail) {
      return res.status(400).json({ message: "User email is required" });
    }

    const pool = await poolPromise;

    // Find today's open check-in record
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    const existingCheckIn = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("today", sql.NVarChar, today)
      .query(`
        SELECT id, AttendenceId, checkInTime, checkinLocationLat, checkinLocationLong, checkinFace
        FROM Attendences
        WHERE userEmail = @userEmail
          AND CAST(checkInTime AS DATE) = @today
          AND checkOutTime IS NULL
      `);

    if (existingCheckIn.recordset.length === 0) {
      await saveLog(req, "CHECKOUT_ATTENDENCE_FAILED", "Attendence", {
        userEmail,
        error: "No open check-in found for today",
      });
      return res.status(400).json({ message: "No open check-in found for today" });
    }

    const { id, AttendenceId, checkInTime, checkinLocationLat, checkinLocationLong, checkinFace } = existingCheckIn.recordset[0];
    const checkOutTime = new Date();

    // Update check-out time
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("checkOutTime", sql.DateTime, checkOutTime)
      .input("checkoutLocationLat", sql.Float, checkoutLocationLat || null)
      .input("checkoutLocationLong", sql.Float, checkoutLocationLong || null)
      .input("checkoutFace", sql.NVarChar(sql.MAX), checkoutFace || null)
      .input("createdBy", sql.NVarChar, effectiveCreatedBy)
      .query(`
        UPDATE Attendences
        SET checkOutTime = @checkOutTime, 
            checkoutLocationLat = @checkoutLocationLat, 
            checkoutLocationLong = @checkoutLocationLong, 
            checkoutFace = @checkoutFace, 
            createdBy = @createdBy
        OUTPUT INSERTED.checkoutLocationLat, INSERTED.checkoutLocationLong, INSERTED.checkoutFace
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "CHECKOUT_ATTENDENCE_FAILED", "Attendence", {
        attendanceId: id,
        userEmail,
        error: "Failed to update check-out",
      });
      return res.status(404).json({ message: "Failed to update check-out" });
    }

    const { checkoutLocationLat: updatedLat, checkoutLocationLong: updatedLong, checkoutFace: updatedFace } = result.recordset[0];
    console.log('Updated check-out record:', { id, AttendenceId, updatedLat, updatedLong, updatedFace });

    // Fetch updated record to get WorkHours
    const updatedRecord = await pool
      .request()
      .input("id", sql.Int, id)
      .query(`
        SELECT id, AttendenceId, userEmail, checkInTime, checkOutTime, checkinLocationLat, checkinLocationLong, checkoutLocationLat, checkoutLocationLong, checkinFace, checkoutFace, WorkHours
        FROM Attendences
        WHERE id = @id
      `);

    // Log the check-out action
    await saveLog(req, "CHECKOUT_ATTENDENCE", "Attendence", {
      attendanceId: id,
      AttendenceId,
      userEmail,
      checkInTime,
      checkOutTime,
      checkinLocationLat,
      checkinLocationLong,
      checkoutLocationLat,
      checkoutLocationLong,
      checkinFace: checkinFace ? 'Image present' : 'No image',
      checkoutFace: checkoutFace ? 'Image received' : 'No image',
      WorkHours: updatedRecord.recordset[0].WorkHours,
    });

    res.status(200).json({
      message: "Check-out successful",
      data: { ...updatedRecord.recordset[0], createdBy: createdByName },
    });
  } catch (error) {
    await saveLog(req, "CHECKOUT_ATTENDENCE_FAILED", "Attendence", {
      userEmail: req.body.userEmail,
      error: error.message,
    });
    console.error("Check-out Error:", error);
    res.status(500).json({ message: "Failed to check out", error: error.message });
  }
});

// Get check-ins by email
router.get("/checkins", async (req, res) => {
  try {
    const { email, startDate, endDate } = req.query;
    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    const pool = await poolPromise;
    let query = `
      SELECT id, AttendenceId, userEmail, checkInTime, checkOutTime, checkinLocationLat, checkinLocationLong, checkoutLocationLat, checkoutLocationLong, checkinFace, checkoutFace, WorkHours, createdBy, createdAt, IsActive
      FROM Attendences
      WHERE userEmail = @userEmail
        AND IsActive = 1
    `;
    const request = pool.request().input("userEmail", sql.NVarChar, email);

    if (startDate && endDate) {
      query += ` AND checkInTime BETWEEN @startDate AND @endDate`;
      request.input("startDate", sql.DateTime, new Date(startDate));
      request.input("endDate", sql.DateTime, new Date(endDate));
    }

    const result = await request.query(query);
    const data = result.recordset || [];

    await saveLog(req, "FETCH_ATTENDENCES_BY_EMAIL", "Attendence", {
      userEmail: email,
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ATTENDENCES_BY_EMAIL_FAILED", "Attendence", {
      userEmail: req.query.email,
      error: error.message,
    });
    console.error("Get Attendences by Email Error:", error);
    res.status(500).json({ message: "Failed to fetch attendences", error: error.message });
  }
});

// Get all attendences
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT id, AttendenceId, userEmail, checkInTime, checkOutTime, checkinLocationLat, checkinLocationLong, checkoutLocationLat, checkoutLocationLong, checkinFace, checkoutFace, WorkHours, createdBy, createdAt, IsActive
      FROM Attendences
    `);
    const data = result.recordset || [];

    await saveLog(req, "FETCH_ALL_ATTENDENCES", "Attendence", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_ATTENDENCES_FAILED", "Attendence", {
      error: error.message,
    });
    console.error("Get All Attendences Error:", error);
    res.status(500).json({ message: "Failed to fetch attendences", error: error.message });
  }
});

// Get attendences by createdBy
router.get("/get", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const effectiveCreatedBy = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("createdBy", sql.NVarChar, effectiveCreatedBy)
      .query(`
        SELECT id, AttendenceId, userEmail, checkInTime, checkOutTime, checkinLocationLat, checkinLocationLong, checkoutLocationLat, checkoutLocationLong, checkinFace, checkoutFace, WorkHours, createdBy, createdAt, IsActive
        FROM Attendences
        WHERE createdBy = @createdBy
      `);
    const data = result.recordset || [];

    await saveLog(req, "FETCH_ATTENDENCES_BY_CREATEDBY", "Attendence", {
      createdBy: effectiveCreatedBy,
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ATTENDENCES_BY_CREATEDBY_FAILED", "Attendence", {
      createdBy: req.body.createdBy || req.headers['user-email'] || 'unknown@pragyavani.com',
      error: error.message,
    });
    console.error("Get Attendences by CreatedBy Error:", error);
    res.status(500).json({ message: "Failed to fetch attendences by createdBy", error: error.message });
  }
});

// Delete attendance
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch attendance details before deletion
    const attendanceResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT userEmail, AttendenceId FROM Attendences WHERE id = @id");

    if (attendanceResult.recordset.length === 0) {
      await saveLog(req, "DELETE_ATTENDENCE", "Attendence", {
        attendanceId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Attendance not found" });
    }

    const { userEmail: attendeeEmail, AttendenceId } = attendanceResult.recordset[0];

    // Perform deletion
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM Attendences WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_ATTENDENCE", "Attendence", {
        attendanceId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Attendance not found" });
    }

    await saveLog(req, "DELETE_ATTENDENCE", "Attendence", {
      attendanceId: req.params.id,
      AttendenceId,
      userEmail: attendeeEmail,
      found: true,
    });

    res.status(200).json({ message: "Attendance deleted successfully" });
  } catch (error) {
    await saveLog(req, "DELETE_ATTENDENCE_FAILED", "Attendence", {
      attendanceId: req.params.id,
      error: error.message,
    });
    console.error("Delete Attendance Error:", error);
    res.status(500).json({ message: "Failed to delete attendance", error: error.message });
  }
});

// Update attendance
router.post("/update", async (req, res) => {
  try {
    const { id, userEmail, checkInTime, checkOutTime, checkinLocationLat, checkinLocationLong, checkoutLocationLat, checkoutLocationLong, checkinFace, checkoutFace, createdBy } = req.body;
    if (!id) {
      return res.status(400).json({ message: "Attendance ID is required for update" });
    }

    const effectiveCreatedBy = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(effectiveCreatedBy);

    console.log('Update request body:', req.body); // Log incoming data

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("userEmail", sql.NVarChar, userEmail)
      .input("checkInTime", sql.DateTime, checkInTime ? new Date(checkInTime) : null)
      .input("checkOutTime", sql.DateTime, checkOutTime ? new Date(checkOutTime) : null)
      .input("checkinLocationLat", sql.Float, checkinLocationLat || null)
      .input("checkinLocationLong", sql.Float, checkinLocationLong || null)
      .input("checkoutLocationLat", sql.Float, checkoutLocationLat || null)
      .input("checkoutLocationLong", sql.Float, checkoutLocationLong || null)
      .input("checkinFace", sql.NVarChar(sql.MAX), checkinFace || null)
      .input("checkoutFace", sql.NVarChar(sql.MAX), checkoutFace || null)
      .input("createdBy", sql.NVarChar, effectiveCreatedBy)
      .query(`
        UPDATE Attendences 
        SET userEmail = @userEmail, 
            checkInTime = @checkInTime, 
            checkOutTime = @checkOutTime, 
            checkinLocationLat = @checkinLocationLat, 
            checkinLocationLong = @checkinLocationLong, 
            checkoutLocationLat = @checkoutLocationLat, 
            checkoutLocationLong = @checkoutLocationLong, 
            checkinFace = @checkinFace, 
            checkoutFace = @checkoutFace, 
            createdBy = @createdBy
        OUTPUT INSERTED.checkinLocationLat, INSERTED.checkinLocationLong, INSERTED.checkoutLocationLat, INSERTED.checkoutLocationLong, INSERTED.checkinFace, INSERTED.checkoutFace
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_ATTENDENCE", "Attendence", {
        attendanceId: id,
        found: false,
      });
      return res.status(404).json({ message: "Attendance not found" });
    }

    const { checkinLocationLat: updatedCheckinLat, checkinLocationLong: updatedCheckinLong, checkoutLocationLat: updatedCheckoutLat, checkoutLocationLong: updatedCheckoutLong, checkinFace: updatedCheckinFace, checkoutFace: updatedCheckoutFace } = result.recordset[0];
    console.log('Updated attendance record:', { id, updatedCheckinLat, updatedCheckinLong, updatedCheckoutLat, updatedCheckoutLong, checkinFace: updatedCheckinFace ? 'Image present' : 'No image', checkoutFace: updatedCheckoutFace ? 'Image present' : 'No image' });

    // Fetch updated record to get WorkHours
    const updatedRecord = await pool
      .request()
      .input("id", sql.Int, id)
      .query(`
        SELECT id, AttendenceId, userEmail, checkInTime, checkOutTime, checkinLocationLat, checkinLocationLong, checkoutLocationLat, checkoutLocationLong, checkinFace, checkoutFace, WorkHours
        FROM Attendences
        WHERE id = @id
      `);

    await saveLog(req, "UPDATE_ATTENDENCE", "Attendence", {
      attendanceId: id,
      AttendenceId: updatedRecord.recordset[0].AttendenceId,
      userEmail,
      checkinLocationLat,
      checkinLocationLong,
      checkoutLocationLat,
      checkoutLocationLong,
      checkinFace: checkinFace ? 'Image received' : 'No image',
      checkoutFace: checkoutFace ? 'Image received' : 'No image',
      found: true,
    });

    res.status(200).json({
      message: "Attendance updated successfully",
      data: { ...updatedRecord.recordset[0], createdBy: createdByName },
    });
  } catch (error) {
    await saveLog(req, "UPDATE_ATTENDENCE_FAILED", "Attendence", {
      attendanceId: req.body.id,
      userEmail: req.body.userEmail,
      error: error.message,
    });
    console.error("Update Attendance Error:", error);
    res.status(500).json({ message: "Failed to update attendance", error: error.message });
  }
});

module.exports = router;