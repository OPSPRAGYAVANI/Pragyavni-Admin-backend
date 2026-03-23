const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/challan");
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

// Function to generate DC number
const generateDcNo = async (pool) => {
  const result = await pool.request().query(`
    SELECT MAX(id) AS maxId FROM challan
  `);
  const maxId = result.recordset[0].maxId || 0;
  const counter = maxId + 1;
  return `DC${String(counter).padStart(3, '0')}`;
};

// Add Challan
router.post("/add", async (req, res) => {
  try {
    const {
      pid,
      poNumber,
      customerName,
      date,
      deliveryAddress,
      materials,
      createdBy,
    } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!pid || !customerName || !deliveryAddress || !materials || !materials.length) {
      return res.status(400).json({ message: "Please fill all required fields and include at least one material" });
    }

    const pool = await poolPromise;
    const dcNo = await generateDcNo(pool);

    // Start transaction
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      // Insert Challan
      const challanResult = await transaction
        .request()
        .input("dcNo", sql.NVarChar, dcNo)
        .input("pid", sql.NVarChar, pid)
        .input("poNumber", sql.NVarChar, poNumber || null)
        .input("customerName", sql.NVarChar, customerName)
        .input("date", sql.Date, date || null)
        .input("deliveryAddress", sql.NVarChar, deliveryAddress)
        .input("createdBy", sql.NVarChar, userEmail)
        .query(`
          INSERT INTO challan (dcNo, pid, poNumber, customerName, date, deliveryAddress, createdBy)
          OUTPUT INSERTED.id
          VALUES (@dcNo, @pid, @poNumber, @customerName, @date, @deliveryAddress, @createdBy)
        `);

      const challanId = challanResult.recordset[0].id;

      // Insert materials
      for (const material of materials) {
        if (!material.material || !material.description || !material.unit || !material.qty) {
          throw new Error("Each material must have material name, description, unit, and quantity");
        }
        await transaction
          .request()
          .input("challanId", sql.Int, challanId)
          .input("material", sql.NVarChar, material.material)
          .input("description", sql.NVarChar, material.description)
          .input("unit", sql.NVarChar, material.unit)
          .input("qty", sql.Int, material.qty)
          .query(`
            INSERT INTO challan_materials (challanId, material, description, unit, qty)
            VALUES (@challanId, @material, @description, @unit, @qty)
          `);
      }

      // Commit transaction
      await transaction.commit();

      // Log the create action
      await saveLog(req, "CREATE_CHALLAN", "Challan", {
        challanId,
        dcNo,
        customerName,
        materialCount: materials.length,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail;
      const cc = reportingManagerEmail
        ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com']
        : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

      // Email notification
      const subject = `New Challan Added: ${dcNo} by ${createdByName}`;
      const description = `New Challan Added: ${dcNo}\nCustomer: ${customerName}\nCreated By: ${createdByName || 'N/A'}\nMaterials: ${materials.length}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(201).json({
        message: "Challan added successfully",
        data: { id: challanId, dcNo, ...req.body },
      });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    await saveLog(req, "CREATE_CHALLAN_FAILED", "Challan", {
      dcNo: req.body.dcNo,
      customerName: req.body.customerName,
      error: error.message,
    });
    console.error("Add Challan Error:", error);
    res.status(500).json({ message: "Failed to add Challan", error: error.message });
  }
});

// Get all Challans
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const challanResult = await pool.request().query(`
      SELECT c.*, cm.id AS materialId, cm.material, cm.description, cm.unit, cm.qty
      FROM challan c
      LEFT JOIN challan_materials cm ON c.id = cm.challanId
      WHERE c.isActive = 1
    `);

    // Group materials by Challan
    const challans = {};
    for (const row of challanResult.recordset) {
      if (!challans[row.id]) {
        challans[row.id] = {
          id: row.id,
          dcNo: row.dcNo,
          pid: row.pid,
          poNumber: row.poNumber,
          customerName: row.customerName,
          date: row.date,
          deliveryAddress: row.deliveryAddress,
          createdBy: row.createdBy,
          createdAt: row.createdAt,
          materials: [],
        };
      }
      if (row.materialId) {
        challans[row.id].materials.push({
          id: row.materialId,
          material: row.material,
          description: row.description,
          unit: row.unit,
          qty: row.qty,
        });
      }
    }

    const data = Object.values(challans);

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_CHALLAN", "Challan", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_CHALLAN_FAILED", "Challan", {
      error: error.message,
    });
    console.error("Get All Challans Error:", error);
    res.status(500).json({ message: "Failed to fetch Challans", error: error.message });
  }
});

// Update Challan
router.post("/update", async (req, res) => {
  try {
    const {
      id,
      pid,
      poNumber,
      customerName,
      date,
      deliveryAddress,
      materials,
      createdBy,
    } = req.body;

    if (!id) {
      return res.status(400).json({ message: "Challan ID is required for update" });
    }

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!pid || !customerName || !deliveryAddress || !materials || !materials.length) {
      return res.status(400).json({ message: "Please fill all required fields and include at least one material" });
    }

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      // Update Challan
      const challanResult = await transaction
        .request()
        .input("id", sql.Int, id)
        .input("pid", sql.NVarChar, pid)
        .input("poNumber", sql.NVarChar, poNumber || null)
        .input("customerName", sql.NVarChar, customerName)
        .input("date", sql.Date, date || null)
        .input("deliveryAddress", sql.NVarChar, deliveryAddress)
        .input("createdBy", sql.NVarChar, userEmail)
        .query(`
          UPDATE challan
          SET pid = @pid, poNumber = @poNumber, customerName = @customerName,
              date = @date, deliveryAddress = @deliveryAddress, createdBy = @createdBy
          WHERE id = @id
        `);

      if (challanResult.rowsAffected[0] === 0) {
        await transaction.rollback();
        await saveLog(req, "UPDATE_CHALLAN", "Challan", {
          challanId: id,
          found: false,
        });
        return res.status(404).json({ message: "Challan not found" });
      }

      // Delete existing materials
      await transaction
        .request()
        .input("challanId", sql.Int, id)
        .query(`DELETE FROM challan_materials WHERE challanId = @challanId`);

      // Insert new materials
      for (const material of materials) {
        if (!material.material || !material.description || !material.unit || !material.qty) {
          throw new Error("Each material must have material name, description, unit, and quantity");
        }
        await transaction
          .request()
          .input("challanId", sql.Int, id)
          .input("material", sql.NVarChar, material.material)
          .input("description", sql.NVarChar, material.description)
          .input("unit", sql.NVarChar, material.unit)
          .input("qty", sql.Int, material.qty)
          .query(`
            INSERT INTO challan_materials (challanId, material, description, unit, qty)
            VALUES (@challanId, @material, @description, @unit, @qty)
          `);
      }

      // Commit transaction
      await transaction.commit();

      // Log the update action
      await saveLog(req, "UPDATE_CHALLAN", "Challan", {
        challanId: id,
        customerName,
        materialCount: materials.length,
        found: true,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail;
      const cc = reportingManagerEmail
        ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com']
        : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

      // Email notification
      const subject = `Challan Updated: ${id} by ${createdByName}`;
      const description = `Challan Updated: ${id}\nCustomer: ${customerName}\nUpdated By: ${createdByName || 'N/A'}\nMaterials: ${materials.length}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(200).json({ message: "Challan updated successfully" });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    await saveLog(req, "UPDATE_CHALLAN_FAILED", "Challan", {
      challanId: req.body.id,
      customerName: req.body.customerName,
      error: error.message,
    });
    console.error("Update Challan Error:", error);
    res.status(500).json({ message: "Failed to update Challan", error: error.message });
  }
});

// Delete Challan
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch Challan details before deletion
    const challanResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT dcNo, customerName FROM challan WHERE id = @id");

    if (challanResult.recordset.length === 0) {
      await saveLog(req, "DELETE_CHALLAN", "Challan", {
        challanId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Challan not found" });
    }

    const { dcNo, customerName } = challanResult.recordset[0];

    // Delete Challan (materials are automatically deleted due to ON DELETE CASCADE)
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM challan WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_CHALLAN", "Challan", {
        challanId: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Challan not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_CHALLAN", "Challan", {
      challanId: req.params.id,
      dcNo,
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
    const subject = `Challan Deleted: ${dcNo} by ${createdByName}`;
    const description = `Challan Deleted: ${dcNo}\nCustomer: ${customerName}\nDeleted By: ${createdByName || 'N/A'}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Challan deleted successfully" });
  } catch (error) {
    await saveLog(req, "DELETE_CHALLAN_FAILED", "Challan", {
      challanId: req.params.id,
      error: error.message,
    });
    console.error("Delete Challan Error:", error);
    res.status(500).json({ message: "Failed to delete Challan", error: error.message });
  }
});

module.exports = router;