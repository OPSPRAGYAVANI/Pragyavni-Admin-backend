const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/offerLetterModel");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");

// Helper: Extract name from email
const getCreatedByName = (email) => {
  if (!email) return "N/A";
  return email.split("@")[0];
};

// Helper: Fetch reporting manager email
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

    if (result.recordset.length === 0) return null;
    const reportingManagerName = result.recordset[0].reportingManager;
    if (!reportingManagerName) return null;

    const managerResult = await pool
      .request()
      .input("name", sql.NVarChar, reportingManagerName)
      .query(`
        SELECT email
        FROM employees
        WHERE name = @name
      `);

    return managerResult.recordset.length > 0
      ? managerResult.recordset[0].email
      : null;
  } catch (error) {
    console.error("Error fetching reporting manager:", error);
    return null;
  }
};

// ===============================
// 📘 GET LATEST IDS
// ===============================
router.get("/getLatestIds", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT 
        ISNULL(MAX(CASE WHEN empid LIKE 'PS%' THEN CAST(SUBSTRING(empid, 3, LEN(empid) - 2) AS INT) ELSE 0 END), 0) AS latestEmpNumber,
        ISNULL(MAX(CASE WHEN internshipId LIKE 'INT%' THEN CAST(SUBSTRING(internshipId, 4, LEN(internshipId) - 3) AS INT) ELSE 0 END), 0) AS latestInternNumber
      FROM offerLetters
    `);
    const { latestEmpNumber, latestInternNumber } = result.recordset[0];
    res.status(200).json({ latestEmpNumber, latestInternNumber });
  } catch (error) {
    console.error("Get Latest IDs Error:", error);
    res.status(500).json({ message: "Failed to fetch latest IDs", error: error.message });
  }
});

// ===============================
// 🟩 ADD OFFER LETTER (address included)
// ===============================
router.post("/add", async (req, res) => {
  try {
    const {
      name,
      empid,
      location,
      position,
      reportingManager,
      joiningDate,
      email,
      jobStatus,
      createdBy,
      salary,
      internshipId,
      address
    } = req.body;

    console.log("🟩 Request Body Received:", req.body);

    if (!name || !email || !jobStatus) {
      return res.status(400).json({
        message: "Missing required fields: name, email and jobStatus are required",
      });
    }

    const pool = await poolPromise;
    const insertEmpId = jobStatus === "full-time" ? empid || null : null;
    const insertInternId = jobStatus === "internship" ? internshipId || null : null;

    const query = `
      INSERT INTO offerLetters 
      (name, empid, location, position, reportingManager, joiningDate, email, createdBy, jobStatus, internshipId, salary, address)
      VALUES 
      (@name, @empid, @location, @position, @reportingManager, @joiningDate, @email, @createdBy, @jobStatus, @internshipId, @salary, @address)
    `;

    const result = await pool
      .request()
      .input("name", sql.NVarChar(255), name)
      .input("empid", sql.NVarChar(50), insertEmpId)
      .input("location", sql.NVarChar(255), location || null)
      .input("position", sql.NVarChar(255), position || null)
      .input("reportingManager", sql.NVarChar(255), reportingManager || null)
      .input("joiningDate", sql.Date, joiningDate || null)
      .input("email", sql.NVarChar(255), email)
      .input("createdBy", sql.NVarChar(255), createdBy || "System")
      .input("jobStatus", sql.NVarChar(50), jobStatus)
      .input("internshipId", sql.NVarChar(50), insertInternId)
      .input("salary", sql.NVarChar(50), salary || null)
      .input("address", sql.NVarChar(255), address || null)
      .query(query);

    res.status(200).json({
      message: "Offer Letter Added Successfully",
      data: { name, jobStatus, address },
    });
  } catch (error) {
    console.error("❌ Add Offer Letter Error:", error);
    res.status(500).json({ message: "Server Error" });
  }
});

// ===============================
// 🟨 UPDATE OFFER LETTER (address included)
// ===============================
router.post("/update", async (req, res) => {
  try {
    const {
      id,
      name,
      jobStatus,
      empid,
      location,
      salary,
      position,
      reportingManager,
      joiningDate,
      email,
      createdBy,
      address
    } = req.body;

    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    if (!id || !name || !email || !jobStatus || !createdBy) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    const pool = await poolPromise;

    const offerLetterResult = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT name, jobStatus, empid, internshipId FROM offerLetters WHERE id = @id");

    if (offerLetterResult.recordset.length === 0) {
      await saveLog(req, "UPDATE_OFFER_LETTER", "OfferLetter", { offerLetterId: id, found: false });
      return res.status(404).json({ message: "Offer letter not found" });
    }

    const oldData = offerLetterResult.recordset[0];
    const updateEmpId = jobStatus === "full-time" ? empid : null;
    const updateInternId = jobStatus === "internship" ? empid : null;

    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("name", sql.NVarChar, name)
      .input("jobStatus", sql.NVarChar, jobStatus)
      .input("empid", sql.NVarChar, updateEmpId)
      .input("internshipId", sql.NVarChar, updateInternId)
      .input("location", sql.NVarChar, location)
      .input("salary", sql.NVarChar, salary)
      .input("position", sql.NVarChar, position)
      .input("reportingManager", sql.NVarChar, reportingManager)
      .input("joiningDate", sql.Date, joiningDate)
      .input("email", sql.NVarChar, email)
      .input("createdBy", sql.NVarChar, createdBy)
      .input("address", sql.NVarChar, address || null)
      .query(`
        UPDATE offerLetters 
        SET name = @name, jobStatus = @jobStatus, empid = @empid, internshipId = @internshipId, 
            location = @location, salary = @salary, position = @position, 
            reportingManager = @reportingManager, joiningDate = @joiningDate, email = @email, 
            createdBy = @createdBy, address = @address
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0)
      return res.status(404).json({ message: "Offer letter not found" });

    // Log + Email
    await saveLog(req, "UPDATE_OFFER_LETTER", "OfferLetter", {
      offerLetterId: id,
      name,
      jobStatus,
      address,
      updatedBy: createdByName,
    });

    res.status(200).json({ message: "Offer letter updated successfully" });
  } catch (error) {
    await saveLog(req, "UPDATE_OFFER_LETTER_FAILED", "OfferLetter", {
      offerLetterId: req.body.id,
      error: error.message,
    });
    console.error("Update Offer Letter Error:", error);
    res.status(500).json({ message: "Failed to update offer letter", error: error.message });
  }
});

// ===============================
// 📗 GET ALL OFFER LETTERS (address included)
// ===============================
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM offerLetters ORDER BY id DESC");
    const data = result.recordset || [];

    await saveLog(req, "FETCH_ALL_OFFER_LETTERS", "OfferLetter", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_OFFER_LETTERS_FAILED", "OfferLetter", {
      error: error.message,
    });
    console.error("Get All Offer Letters Error:", error);
    res.status(500).json({ message: "Failed to fetch offer letters", error: error.message });
  }
});

// ===============================
// ❌ DELETE OFFER LETTER (no change needed)
// ===============================
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    const offerLetterResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT name, jobStatus, empid, internshipId FROM offerLetters WHERE id = @id");

    if (offerLetterResult.recordset.length === 0)
      return res.status(404).json({ message: "Offer letter not found" });

    const { name, jobStatus, empid, internshipId } = offerLetterResult.recordset[0];

    await pool.request().input("id", sql.Int, req.params.id).query("DELETE FROM offerLetters WHERE id = @id");

    await saveLog(req, "DELETE_OFFER_LETTER", "OfferLetter", {
      offerLetterId: req.params.id,
      name,
      empid,
      internshipId,
      found: true,
    });

    res.status(200).json({ message: "Offer letter deleted successfully" });
  } catch (error) {
    await saveLog(req, "DELETE_OFFER_LETTER_FAILED", "OfferLetter", {
      offerLetterId: req.params.id,
      error: error.message,
    });
    console.error("Delete Offer Letter Error:", error);
    res.status(500).json({ message: "Failed to delete offer letter", error: error.message });
  }
});

module.exports = router;