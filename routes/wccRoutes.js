const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/wcc");
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");
const router = express.Router();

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

// Function to generate certificate number
const generateCertificateNo = async (pool) => {
  const result = await pool.request().query(`
    SELECT MAX(id) AS maxId FROM wcc
  `);
  const maxId = result.recordset[0].maxId || 0;
  const counter = maxId + 1;
  return `PSWCC${String(counter).padStart(3, '0')}`;
};

// Add WCC
router.post("/add", async (req, res) => {
  try {
    const {
      projectID,
      customerName,
      poNumber,
      workStatus,
      placeOfWork,
      workLocation,
      deliveryAddress,
      completionDate,
      items,
      createdBy,
    } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!projectID || !customerName || !workStatus || !placeOfWork || !workLocation || !deliveryAddress || !items || !items.length) {
      return res.status(400).json({ message: "Please fill all required fields, including Project ID, and include at least one item" });
    }

    const pool = await poolPromise;
    const certificateNo = await generateCertificateNo(pool);

    // Start transaction
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      // Insert WCC
      const wccResult = await transaction
        .request()
        .input("certificateNo", sql.NVarChar, certificateNo)
        .input("projectID", sql.NVarChar, projectID)
        .input("customerName", sql.NVarChar, customerName)
        .input("poNumber", sql.NVarChar, poNumber || null)
        .input("workStatus", sql.NVarChar, workStatus)
        .input("placeOfWork", sql.NVarChar, placeOfWork)
        .input("workLocation", sql.NVarChar, workLocation)
        .input("deliveryAddress", sql.NVarChar, deliveryAddress)
        .input("completionDate", sql.Date, completionDate || null)
        .input("createdBy", sql.NVarChar, userEmail)
        .query(`
          INSERT INTO wcc (certificateNo, projectID, customerName, poNumber, workStatus, placeOfWork, workLocation, deliveryAddress, completionDate, createdBy)
          OUTPUT INSERTED.id
          VALUES (@certificateNo, @projectID, @customerName, @poNumber, @workStatus, @placeOfWork, @workLocation, @deliveryAddress, @completionDate, @createdBy)
        `);

      const wccId = wccResult.recordset[0].id;

      // Insert items
      for (const item of items) {
        if (!item.itemDescription || !item.unit || !item.quantity) {
          throw new Error("Each item must have description, unit, and quantity");
        }
        await transaction
          .request()
          .input("wccId", sql.Int, wccId)
          .input("itemDescription", sql.NVarChar, item.itemDescription)
          .input("unit", sql.NVarChar, item.unit)
          .input("quantity", sql.Int, item.quantity)
          .query(`
            INSERT INTO wcc_items (wccId, itemDescription, unit, quantity)
            VALUES (@wccId, @itemDescription, @unit, @quantity)
          `);
      }

      // Commit transaction
      await transaction.commit();

      // Log the create action
      await saveLog(req, "CREATE_WCC", "WCC", {
        wccId,
        certificateNo,
        projectID,
        customerName,
        itemCount: items.length,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail;
      const cc = reportingManagerEmail
        ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com']
        : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

      // Email notification
      const subject = `New WCC Added: ${certificateNo} by ${createdByName}`;
      const description = `New WCC Added: ${certificateNo}\nProject ID: ${projectID}\nCustomer: ${customerName}\nCreated By: ${createdByName || 'N/A'}\nItems: ${items.length}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(201).json({
        message: "WCC added successfully",
        data: { id: wccId, certificateNo, projectID, ...req.body },
      });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    await saveLog(req, "CREATE_WCC_FAILED", "WCC", {
      certificateNo: req.body.certificateNo,
      projectID: req.body.projectID,
      customerName: req.body.customerName,
      error: error.message,
    });
    console.error("Add WCC Error:", error);
    res.status(500).json({ message: "Failed to add WCC", error: error.message });
  }
});

// Get all WCCs
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const wccResult = await pool.request().query(`
      SELECT w.*, wi.id AS itemId, wi.itemDescription, wi.unit, wi.quantity
      FROM wcc w
      LEFT JOIN wcc_items wi ON w.id = wi.wccId
      WHERE w.isActive = 1
    `);

    // Group items by WCC
    const wccs = {};
    for (const row of wccResult.recordset) {
      if (!wccs[row.id]) {
        wccs[row.id] = {
          id: row.id,
          certificateNo: row.certificateNo,
          projectID: row.projectID,
          customerName: row.customerName,
          poNumber: row.poNumber,
          workStatus: row.workStatus,
          placeOfWork: row.placeOfWork,
          workLocation: row.workLocation,
          deliveryAddress: row.deliveryAddress,
          completionDate: row.completionDate,
          createdBy: row.createdBy,
          createdAt: row.createdAt,
          items: [],
        };
      }
      if (row.itemId) {
        wccs[row.id].items.push({
          id: row.itemId,
          itemDescription: row.itemDescription,
          unit: row.unit,
          quantity: row.quantity,
        });
      }
    }

    const data = Object.values(wccs);

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_WCC", "WCC", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_WCC_FAILED", "WCC", {
      error: error.message,
    });
    console.error("Get All WCCs Error:", error);
    res.status(500).json({ message: "Failed to fetch WCCs", error: error.message });
  }
});

// Update WCC
router.post("/update", async (req, res) => {
  try {
    const {
      id,
      projectID,
      customerName,
      poNumber,
      workStatus,
      placeOfWork,
      workLocation,
      deliveryAddress,
      completionDate,
      items,
      createdBy,
    } = req.body;

    if (!id) {
      return res.status(400).json({ message: "WCC ID is required for update" });
    }

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!projectID || !customerName || !workStatus || !placeOfWork || !workLocation || !deliveryAddress || !items || !items.length) {
      return res.status(400).json({ message: "Please fill all required fields, including Project ID, and include at least one item" });
    }

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      // Update WCC
      const wccResult = await transaction
        .request()
        .input("id", sql.Int, id)
        .input("projectID", sql.NVarChar, projectID)
        .input("customerName", sql.NVarChar, customerName)
        .input("poNumber", sql.NVarChar, poNumber || null)
        .input("workStatus", sql.NVarChar, workStatus)
        .input("placeOfWork", sql.NVarChar, placeOfWork)
        .input("workLocation", sql.NVarChar, workLocation)
        .input("deliveryAddress", sql.NVarChar, deliveryAddress)
        .input("completionDate", sql.Date, completionDate || null)
        .input("createdBy", sql.NVarChar, userEmail)
        .query(`
          UPDATE wcc
          SET projectID = @projectID, customerName = @customerName, poNumber = @poNumber, workStatus = @workStatus,
              placeOfWork = @placeOfWork, workLocation = @workLocation, deliveryAddress = @deliveryAddress,
              completionDate = @completionDate, createdBy = @createdBy
          WHERE id = @id
        `);

      if (wccResult.rowsAffected[0] === 0) {
        await transaction.rollback();
        await saveLog(req, "UPDATE_WCC", "WCC", {
          wccId: id,
          found: false,
        });
        return res.status(404).json({ message: "WCC not found" });
      }

      // Delete existing items
      await transaction
        .request()
        .input("wccId", sql.Int, id)
        .query(`DELETE FROM wcc_items WHERE wccId = @wccId`);

      // Insert new items
      for (const item of items) {
        if (!item.itemDescription || !item.unit || !item.quantity) {
          throw new Error("Each item must have description, unit, and quantity");
        }
        await transaction
          .request()
          .input("wccId", sql.Int, id)
          .input("itemDescription", sql.NVarChar, item.itemDescription)
          .input("unit", sql.NVarChar, item.unit)
          .input("quantity", sql.Int, item.quantity)
          .query(`
            INSERT INTO wcc_items (wccId, itemDescription, unit, quantity)
            VALUES (@wccId, @itemDescription, @unit, @quantity)
          `);
      }

      // Commit transaction
      await transaction.commit();

      // Log the update action
      await saveLog(req, "UPDATE_WCC", "WCC", {
        wccId: id,
        projectID,
        customerName,
        itemCount: items.length,
        found: true,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail;
      const cc = reportingManagerEmail
        ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com']
        : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

      // Email notification
      const subject = `WCC Updated: ${id} by ${createdByName}`;
      const description = `WCC Updated: ${id}\nProject ID: ${projectID}\nCustomer: ${customerName}\nUpdated By: ${createdByName || 'N/A'}\nItems: ${items.length}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(200).json({ message: "WCC updated successfully" });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    await saveLog(req, "UPDATE_WCC_FAILED", "WCC", {
      wccId: req.body.id,
      projectID: req.body.projectID,
      customerName: req.body.customerName,
      error: error.message,
    });
    console.error("Update WCC Error:", error);
    res.status(500).json({ message: "Failed to update WCC", error: error.message });
  }
});

// Delete WCC
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch WCC details before deletion
    const wccResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT certificateNo, projectID, customerName FROM wcc WHERE id = @id");

    if (wccResult.recordset.length === 0) {
      await saveLog(req, "DELETE_WCC", "WCC", {
        wccId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "WCC not found" });
    }

    const { certificateNo, projectID, customerName } = wccResult.recordset[0];

    // Delete WCC (items are automatically deleted due to ON DELETE CASCADE)
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM wcc WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_WCC", "WCC", {
        wccId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "WCC not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_WCC", "WCC", {
      wccId: req.params.id,
      certificateNo,
      projectID,
      customerName,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail
      ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com']
      : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `WCC Deleted: ${certificateNo} by ${createdByName}`;
    const description = `WCC Deleted: ${certificateNo}\nProject ID: ${projectID}\nCustomer: ${customerName}\nDeleted By: ${createdByName || 'N/A'}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "WCC deleted successfully" });
  } catch (error) {
    await saveLog(req, "DELETE_WCC_FAILED", "WCC", {
      wccId: req.params.id,
      error: error.message,
    });
    console.error("Delete WCC Error:", error);
    res.status(500).json({ message: "Failed to delete WCC", error: error.message });
  }
});

module.exports = router;