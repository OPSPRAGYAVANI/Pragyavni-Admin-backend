const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/notification");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0]; // Extracts name before '@' symbol
};

// Function to fetch reporting manager's email
const getReportingManagerEmail = async (userEmail, pool) => {
  try {
    const result = await pool
      .request()
      .input("email", sql.NVarChar, userEmail)
      .query(`
        SELECT reportingManager
        FROM employees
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

    // Fetch the email of the reporting manager
    const managerResult = await pool
      .request()
      .input("name", sql.NVarChar, reportingManagerName)
      .query(`
        SELECT email
        FROM employees
        WHERE name = @name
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

// Add notification
router.post("/addnotification", async (req, res) => {
  try {
    const { Message, createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!Message) {
      return res.status(400).json({ message: "Message is required" });
    }
    if (Message.length > 500) {
      return res.status(400).json({ message: "Message must be 500 characters or fewer" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("Message", sql.NVarChar, Message)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO notifications (Message, CreatedBy)
        OUTPUT INSERTED.id AS NotificationID
        VALUES (@Message, @CreatedBy)
      `);

    const notificationID = result.recordset[0].NotificationID;

    // Log the create action
    await saveLog(req, "CREATE_NOTIFICATION", "Notification", {
      notificationID,
      Message,
      CreatedBy: userEmail,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `New Notification Added by ${createdByName}`;
    const description = `New Notification: ${Message}\nCreated By: ${createdByName || 'N/A'}\nNotification ID: ${notificationID}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "Notification added successfully",
      data: { NotificationID: notificationID, CreatedBy: createdByName, Message },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_NOTIFICATION_FAILED", "Notification", {
      Message: req.body.Message,
      CreatedBy: req.body.createdBy,
      error: error.message,
    });
    console.error("Add Notification Error:", error);
    res.status(500).json({ message: "Failed to add notification", error: error.message });
  }
});

// Get all notifications
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM notifications");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_NOTIFICATIONS", "Notification", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_NOTIFICATIONS_FAILED", "Notification", {
      error: error.message,
    });
    console.error("Get All Notifications Error:", error);
    res.status(500).json({ message: "Failed to fetch notifications", error: error.message });
  }
});

// Update notification
router.post("/update", async (req, res) => {
  try {
    const { id, Message, createdBy } = req.body;
    if (!id) {
      return res.status(400).json({ message: "Notification ID is required for update" });
    }
    if (!Message) {
      return res.status(400).json({ message: "Message is required" });
    }
    if (Message.length > 500) {
      return res.status(400).json({ message: "Message must be 500 characters or fewer" });
    }

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("Message", sql.NVarChar, Message)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        UPDATE notifications 
        SET Message = @Message, CreatedBy = @CreatedBy
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_NOTIFICATION", "Notification", {
        notificationID: id,
        found: false,
      });
      return res.status(404).json({ message: "Notification not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_NOTIFICATION", "Notification", {
      notificationID: id,
      Message,
      CreatedBy: userEmail,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Notification Updated by ${createdByName}`;
    const description = `Notification Updated: ${Message}\nUpdated By: ${createdByName || 'N/A'}\nNotification ID: ${id}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Notification updated successfully" });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_NOTIFICATION_FAILED", "Notification", {
      notificationID: req.body.id,
      Message: req.body.Message,
      CreatedBy: req.body.createdBy,
      error: error.message,
    });
    console.error("Update Notification Error:", error);
    res.status(500).json({ message: "Failed to update notification", error: error.message });
  }
});

// Delete notification
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch notification details before deletion
    const notificationResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT Message FROM notifications WHERE id = @id");

    if (notificationResult.recordset.length === 0) {
      await saveLog(req, "DELETE_NOTIFICATION", "Notification", {
        notificationID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Notification not found" });
    }

    const { Message } = notificationResult.recordset[0];

    // Perform deletion
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM notifications WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_NOTIFICATION", "Notification", {
        notificationID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Notification not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_NOTIFICATION", "Notification", {
      notificationID: req.params.id,
      Message,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Notification Deleted by ${createdByName}`;
    const description = `Notification Deleted: ${Message}\nDeleted By: ${createdByName || 'N/A'}\nNotification ID: ${req.params.id}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Notification deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_NOTIFICATION_FAILED", "Notification", {
      notificationID: req.params.id,
      error: error.message,
    });
    console.error("Delete Notification Error:", error);
    res.status(500).json({ message: "Failed to delete notification", error: error.message });
  }
});

module.exports = router;