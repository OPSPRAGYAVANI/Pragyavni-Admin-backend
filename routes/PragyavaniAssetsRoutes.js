const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/PragyavaniAssets");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0];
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

// Add asset handover record
router.post("/addAsset", async (req, res) => {
  try {
    const {
      employeeName, handoverDate, personalEmail, empId, contactNumber, legalId,
      officialEmail, workingCity, workingOffice, laptopModel, laptopSerial,
      mobileModel, mobileSerial, mouseModel, mouseSerial, dataCardModel, dataCardSerial,
      laptopBagModel, laptopBagSerial, otherItemsModel, otherItemsSerial,
      recipientName, handoverBy, recipientSignature, handoverSignature,
      recipientDate, handoverEmpId, hrDept, hrDate, createdBy
    } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!employeeName || !handoverDate || !personalEmail || !empId || !contactNumber ||
        !legalId || !officialEmail || !workingCity || !workingOffice ||
        !recipientName || !handoverBy || !recipientSignature || !handoverSignature ||
        !recipientDate || !handoverEmpId || !hrDept || !hrDate) {
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("EmployeeName", sql.NVarChar, employeeName)
      .input("HandoverDate", sql.Date, handoverDate)
      .input("PersonalEmail", sql.NVarChar, personalEmail)
      .input("EmpId", sql.NVarChar, empId)
      .input("ContactNumber", sql.NVarChar, contactNumber)
      .input("LegalId", sql.NVarChar, legalId)
      .input("OfficialEmail", sql.NVarChar, officialEmail)
      .input("WorkingCity", sql.NVarChar, workingCity)
      .input("WorkingOffice", sql.NVarChar, workingOffice)
      .input("LaptopModel", sql.NVarChar, laptopModel || null)
      .input("LaptopSerial", sql.NVarChar, laptopSerial || null)
      .input("MobileModel", sql.NVarChar, mobileModel || null)
      .input("MobileSerial", sql.NVarChar, mobileSerial || null)
      .input("MouseModel", sql.NVarChar, mouseModel || null)
      .input("MouseSerial", sql.NVarChar, mouseSerial || null)
      .input("DataCardModel", sql.NVarChar, dataCardModel || null)
      .input("DataCardSerial", sql.NVarChar, dataCardSerial || null)
      .input("LaptopBagModel", sql.NVarChar, laptopBagModel || null)
      .input("LaptopBagSerial", sql.NVarChar, laptopBagSerial || null)
      .input("OtherItemsModel", sql.NVarChar, otherItemsModel || null)
      .input("OtherItemsSerial", sql.NVarChar, otherItemsSerial || null)
      .input("RecipientName", sql.NVarChar, recipientName)
      .input("HandoverBy", sql.NVarChar, handoverBy)
      .input("RecipientSignature", sql.NVarChar, recipientSignature)
      .input("HandoverSignature", sql.NVarChar, handoverSignature)
      .input("RecipientDate", sql.Date, recipientDate)
      .input("HandoverEmpId", sql.NVarChar, handoverEmpId)
      .input("HrDept", sql.NVarChar, hrDept)
      .input("HrDate", sql.Date, hrDate)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO assets_handover (
          EmployeeName, HandoverDate, PersonalEmail, EmpId, ContactNumber, LegalId,
          OfficialEmail, WorkingCity, WorkingOffice, LaptopModel, LaptopSerial,
          MobileModel, MobileSerial, MouseModel, MouseSerial, DataCardModel, DataCardSerial,
          LaptopBagModel, LaptopBagSerial, OtherItemsModel, OtherItemsSerial,
          RecipientName, HandoverBy, RecipientSignature, HandoverSignature,
          RecipientDate, HandoverEmpId, HrDept, HrDate, CreatedBy
        )
        OUTPUT INSERTED.id AS AssetID
        VALUES (
          @EmployeeName, @HandoverDate, @PersonalEmail, @EmpId, @ContactNumber, @LegalId,
          @OfficialEmail, @WorkingCity, @WorkingOffice, @LaptopModel, @LaptopSerial,
          @MobileModel, @MobileSerial, @MouseModel, @MouseSerial, @DataCardModel, @DataCardSerial,
          @LaptopBagModel, @LaptopBagSerial, @OtherItemsModel, @OtherItemsSerial,
          @RecipientName, @HandoverBy, @RecipientSignature, @HandoverSignature,
          @RecipientDate, @HandoverEmpId, @HrDept, @HrDate, @CreatedBy
        )
      `);

    const assetID = result.recordset[0].AssetID;

    // Log the create action
    await saveLog(req, "CREATE_ASSET_HANDOVER", "Asset", {
      assetID,
      EmployeeName: employeeName,
      EmpId: empId,
      OfficialEmail: officialEmail,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `New Asset Handover: ${employeeName} by ${createdByName}`;
    const description = `New Asset Handover Record\nEmployee: ${employeeName}\nCreated By: ${createdByName || 'N/A'}\nAsset ID: ${assetID}\nEmployee ID: ${empId}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "Asset handover record added successfully",
      data: { AssetID: assetID, CreatedBy: createdByName, ...req.body },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_ASSET_HANDOVER_FAILED", "Asset", {
      EmployeeName: req.body.employeeName,
      EmpId: req.body.empId,
      OfficialEmail: req.body.officialEmail,
      error: error.message,
    });
    console.error("Add Asset Handover Error:", error);
    res.status(500).json({ message: "Failed to add asset handover record", error: error.message });
  }
});

// Get all asset handover records
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM assets_handover");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_ASSETS", "Asset", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_ASSETS_FAILED", "Asset", {
      error: error.message,
    });
    console.error("Get All Assets Error:", error);
    res.status(500).json({ message: "Failed to fetch asset handover records", error: error.message });
  }
});

// Delete asset handover record
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch asset details before deletion
    const assetResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT EmployeeName, EmpId FROM assets_handover WHERE id = @id");

    if (assetResult.recordset.length === 0) {
      await saveLog(req, "DELETE_ASSET_HANDOVER", "Asset", {
        assetID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Asset handover record not found" });
    }

    const { EmployeeName, EmpId } = assetResult.recordset[0];

    // Perform deletion
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM assets_handover WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_ASSET_HANDOVER", "Asset", {
        assetID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Asset handover record not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_ASSET_HANDOVER", "Asset", {
      assetID: req.params.id,
      EmployeeName,
      EmpId,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Asset Handover Deleted: ${EmployeeName} by ${createdByName}`;
    const description = `Asset Handover Deleted\nEmployee: ${EmployeeName}\nDeleted By: ${createdByName || 'N/A'}\nAsset ID: ${req.params.id}\nEmployee ID: ${EmpId}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Asset handover record deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_ASSET_HANDOVER_FAILED", "Asset", {
      assetID: req.params.id,
      error: error.message,
    });
    console.error("Delete Asset Handover Error:", error);
    res.status(500).json({ message: "Failed to delete asset handover record", error: error.message });
  }
});

// Update asset handover record
router.post("/update", async (req, res) => {
  try {
    const {
      id, employeeName, handoverDate, personalEmail, empId, contactNumber, legalId,
      officialEmail, workingCity, workingOffice, laptopModel, laptopSerial,
      mobileModel, mobileSerial, mouseModel, mouseSerial, dataCardModel, dataCardSerial,
      laptopBagModel, laptopBagSerial, otherItemsModel, otherItemsSerial,
      recipientName, handoverBy, recipientSignature, handoverSignature,
      recipientDate, handoverEmpId, hrDept, hrDate, createdBy
    } = req.body;

    if (!id) {
      return res.status(400).json({ message: "Asset ID is required for update" });
    }

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("EmployeeName", sql.NVarChar, employeeName)
      .input("HandoverDate", sql.Date, handoverDate)
      .input("PersonalEmail", sql.NVarChar, personalEmail)
      .input("EmpId", sql.NVarChar, empId)
      .input("ContactNumber", sql.NVarChar, contactNumber)
      .input("LegalId", sql.NVarChar, legalId)
      .input("OfficialEmail", sql.NVarChar, officialEmail)
      .input("WorkingCity", sql.NVarChar, workingCity)
      .input("WorkingOffice", sql.NVarChar, workingOffice)
      .input("LaptopModel", sql.NVarChar, laptopModel || null)
      .input("LaptopSerial", sql.NVarChar, laptopSerial || null)
      .input("MobileModel", sql.NVarChar, mobileModel || null)
      .input("MobileSerial", sql.NVarChar, mobileSerial || null)
      .input("MouseModel", sql.NVarChar, mouseModel || null)
      .input("MouseSerial", sql.NVarChar, mouseSerial || null)
      .input("DataCardModel", sql.NVarChar, dataCardModel || null)
      .input("DataCardSerial", sql.NVarChar, dataCardSerial || null)
      .input("LaptopBagModel", sql.NVarChar, laptopBagModel || null)
      .input("LaptopBagSerial", sql.NVarChar, laptopBagSerial || null)
      .input("OtherItemsModel", sql.NVarChar, otherItemsModel || null)
      .input("OtherItemsSerial", sql.NVarChar, otherItemsSerial || null)
      .input("RecipientName", sql.NVarChar, recipientName)
      .input("HandoverBy", sql.NVarChar, handoverBy)
      .input("RecipientSignature", sql.NVarChar, recipientSignature)
      .input("HandoverSignature", sql.NVarChar, handoverSignature)
      .input("RecipientDate", sql.Date, recipientDate)
      .input("HandoverEmpId", sql.NVarChar, handoverEmpId)
      .input("HrDept", sql.NVarChar, hrDept)
      .input("HrDate", sql.Date, hrDate)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        UPDATE assets_handover
        SET EmployeeName = @EmployeeName, HandoverDate = @HandoverDate, PersonalEmail = @PersonalEmail,
            EmpId = @EmpId, ContactNumber = @ContactNumber, LegalId = @LegalId,
            OfficialEmail = @OfficialEmail, WorkingCity = @WorkingCity, WorkingOffice = @WorkingOffice,
            LaptopModel = @LaptopModel, LaptopSerial = @LaptopSerial,
            MobileModel = @MobileModel, MobileSerial = @MobileSerial,
            MouseModel = @MouseModel, MouseSerial = @MouseSerial,
            DataCardModel = @DataCardModel, DataCardSerial = @DataCardSerial,
            LaptopBagModel = @LaptopBagModel, LaptopBagSerial = @LaptopBagSerial,
            OtherItemsModel = @OtherItemsModel, OtherItemsSerial = @OtherItemsSerial,
            RecipientName = @RecipientName, HandoverBy = @HandoverBy,
            RecipientSignature = @RecipientSignature, HandoverSignature = @HandoverSignature,
            RecipientDate = @RecipientDate, HandoverEmpId = @HandoverEmpId,
            HrDept = @HrDept, HrDate = @HrDate, CreatedBy = @CreatedBy
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_ASSET_HANDOVER", "Asset", {
        assetID: id,
        found: false,
      });
      return res.status(404).json({ message: "Asset handover record not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_ASSET_HANDOVER", "Asset", {
      assetID: id,
      EmployeeName: employeeName,
      EmpId: empId,
      OfficialEmail: officialEmail,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Asset Handover Updated: ${employeeName} by ${createdByName}`;
    const description = `Asset Handover Updated\nEmployee: ${employeeName}\nUpdated By: ${createdByName || 'N/A'}\nAsset ID: ${id}\nEmployee ID: ${empId}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Asset handover record updated successfully" });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_ASSET_HANDOVER_FAILED", "Asset", {
      assetID: req.body.id,
      EmployeeName: req.body.employeeName,
      EmpId: req.body.empId,
      OfficialEmail: req.body.officialEmail,
      error: error.message,
    });
    console.error("Update Asset Handover Error:", error);
    res.status(500).json({ message: "Failed to update asset handover record", error: error.message });
  }
});

module.exports = router;