const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/VisitSite");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return "N/A";
  return email.split("@")[0]; // Extracts name before '@' symbol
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

// Add site visit
router.post("/add", async (req, res) => {
  try {
    const { customerName, visitDate, siteLocation, purpose, notes, createdBy } = req.body;
    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    if (!customerName || !visitDate || !siteLocation || !purpose) {
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("customerName", sql.NVarChar, customerName)
      .input("visitDate", sql.Date, visitDate)
      .input("siteLocation", sql.NVarChar, siteLocation)
      .input("purpose", sql.NVarChar, purpose)
      .input("notes", sql.NVarChar, notes || null)
      .input("createdBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO visitSites (customerName, visitDate, siteLocation, purpose, notes, createdBy)
        OUTPUT INSERTED.id AS visitId, INSERTED.formattedVisitId
        VALUES (@customerName, @visitDate, @siteLocation, @purpose, @notes, @createdBy)
      `);

    const visitId = result.recordset[0].visitId;
    const formattedVisitId = result.recordset[0].formattedVisitId;

    // Log the create action
    await saveLog(req, "CREATE_VISIT", "VisitSite", {
      visitId,
      customerName,
      visitDate,
      siteLocation,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail
      ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"]
      : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

    // Email notification
    const subject = `New Site Visit Added: ${customerName} by ${createdByName}`;
    const description = `New Site Visit Added:\nCustomer: ${customerName}\nVisit ID: ${formattedVisitId}\nVisit Date: ${visitDate}\nCreated By: ${createdByName || "N/A"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "Site visit added successfully",
      data: { visitId, formattedVisitId, ...req.body, createdBy: createdByName },
    });
  } catch (error) {
    await saveLog(req, "CREATE_VISIT_FAILED", "VisitSite", {
      customerName: req.body.customerName,
      visitDate: req.body.visitDate,
      siteLocation: req.body.siteLocation,
      error: error.message,
    });
    console.error("Add Site Visit Error:", error);
    res.status(500).json({ message: "Failed to add site visit", error: error.message });
  }
});

// Get all site visits
router.get("/getall", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM visitSites");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_VISITS", "VisitSite", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_VISITS_FAILED", "VisitSite", {
      error: error.message,
    });
    console.error("Get All Site Visits Error:", error);
    res.status(500).json({ message: "Failed to fetch site visits", error: error.message });
  }
});

// Update site visit
router.post("/update", async (req, res) => {
  try {
    const { id, customerName, visitDate, siteLocation, purpose, notes, createdBy } = req.body;
    if (!id) {
      return res.status(400).json({ message: "Visit ID is required for update" });
    }

    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("customerName", sql.NVarChar, customerName)
      .input("visitDate", sql.Date, visitDate)
      .input("siteLocation", sql.NVarChar, siteLocation)
      .input("purpose", sql.NVarChar, purpose)
      .input("notes", sql.NVarChar, notes || null)
      .input("createdBy", sql.NVarChar, userEmail)
      .query(`
        UPDATE visitSites
        SET customerName = @customerName, visitDate = @visitDate, siteLocation = @siteLocation,
            purpose = @purpose, notes = @notes, createdBy = @createdBy
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_VISIT", "VisitSite", {
        visitId: id,
        found: false,
      });
      return res.status(404).json({ message: "Site visit not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_VISIT", "VisitSite", {
      visitId: id,
      customerName,
      visitDate,
      siteLocation,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail
      ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"]
      : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

    // Email notification
    const subject = `Site Visit Updated: ${customerName} by ${createdByName}`;
    const description = `Site Visit Updated:\nCustomer: ${customerName}\nVisit ID: ${id}\nVisit Date: ${visitDate}\nUpdated By: ${createdByName || "N/A"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Site visit updated successfully" });
  } catch (error) {
    await saveLog(req, "UPDATE_VISIT_FAILED", "VisitSite", {
      visitId: req.body.id,
      customerName: req.body.customerName,
      visitDate: req.body.visitDate,
      siteLocation: req.body.siteLocation,
      error: error.message,
    });
    console.error("Update Site Visit Error:", error);
    res.status(500).json({ message: "Failed to update site visit", error: error.message });
  }
});

// Delete site visit
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch visit details before deletion
    const visitResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT customerName, formattedVisitId, visitDate FROM visitSites WHERE id = @id");

    if (visitResult.recordset.length === 0) {
      await saveLog(req, "DELETE_VISIT", "VisitSite", {
        visitId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Site visit not found" });
    }

    const { customerName, formattedVisitId, visitDate } = visitResult.recordset[0];

    // Perform deletion
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM visitSites WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_VISIT", "VisitSite", {
        visitId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Site visit not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_VISIT", "VisitSite", {
      visitId: req.params.id,
      customerName,
      visitDate,
      formattedVisitId,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail
      ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"]
      : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

    // Email notification
    const subject = `Site Visit Deleted: ${customerName} by ${createdByName}`;
    const description = `Site Visit Deleted:\nCustomer: ${customerName}\nVisit ID: ${formattedVisitId}\nVisit Date: ${visitDate}\nDeleted By: ${createdByName || "N/A"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Site visit deleted successfully" });
  } catch (error) {
    await saveLog(req, "DELETE_VISIT_FAILED", "VisitSite", {
      visitId: req.params.id,
      error: error.message,
    });
    console.error("Delete Site Visit Error:", error);
    res.status(500).json({ message: "Failed to delete site visit", error: error.message });
  }
});

module.exports = router;