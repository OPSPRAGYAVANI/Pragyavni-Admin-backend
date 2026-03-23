const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/Purchase");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs"); // Import saveLog

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return "N/A";
  return email.split("@")[0];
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

// Add Purchase Order
router.post("/addpurchase", async (req, res) => {
  try {
    const {
      PONumber,
      PODate,
      DueDate, // Added DueDate
      VendorName,
      ContactNo,
      DeliveryAddress,
      MaterialWorkDetails,
      Terms,
      Format,
      CreatedBy,
      Items,
      GstNumber,
    } = req.body;
    console.log("Received payload:", JSON.stringify(req.body, null, 2));

    // Validation
    const validationErrors = [];
    if (!PONumber) validationErrors.push("PONumber is required");
    if (!VendorName) validationErrors.push("VendorName is required");
    if (!DeliveryAddress) validationErrors.push("DeliveryAddress is required");
    if (!MaterialWorkDetails) validationErrors.push("MaterialWorkDetails is required");
    if (!DueDate) validationErrors.push("DueDate is required"); // Added validation for DueDate
    if (!Format || !["1", "2"].includes(Format)) validationErrors.push("Format must be '1' or '2'");
    if (!Items || !Array.isArray(Items) || Items.length === 0) {
      validationErrors.push("Items must be a non-empty array");
    } else {
      Items.forEach((item, index) => {
        if (!item.description) validationErrors.push(`Item ${index + 1}: description is required`);
        if (!item.qty || item.qty <= 0) validationErrors.push(`Item ${index + 1}: qty must be greater than 0`);
        if (!item.unit) validationErrors.push(`Item ${index + 1}: unit is required`);
        if (Format === "1" && (item.price === undefined || item.price < 0)) {
          validationErrors.push(`Item ${index + 1}: price must be provided and non-negative for Format 1`);
        }
        if (Format === "2" && (item.supply === undefined || item.supply < 0)) {
          validationErrors.push(`Item ${index + 1}: supply must be provided and non-negative for Format 2`);
        }
        if (Format === "2" && (item.installation === undefined || item.installation < 0)) {
          validationErrors.push(`Item ${index + 1}: installation must be provided and non-negative for Format 2`);
        }
      });
    }

    if (validationErrors.length > 0) {
      console.log("Validation errors:", validationErrors);
      await saveLog(req, "CREATE_PURCHASE_ORDER_FAILED", "Purchase", {
        PONumber,
        VendorName,
        errors: validationErrors,
      });
      return res.status(400).json({ message: "Validation failed", errors: validationErrors });
    }

    const userEmail = CreatedBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      // Log parameters for debugging
      console.log("SQL Parameters:", {
        PONumber,
        PODate,
        DueDate, // Added DueDate
        VendorName,
        ContactNo: ContactNo || null,
        DeliveryAddress,
        MaterialWorkDetails,
        Terms: Terms || null,
        Format,
        CreatedBy: userEmail,
        GstNumber: GstNumber || null,
      });

      const request = transaction.request();
      request.input("PONumber", sql.NVarChar, PONumber);
      request.input("PODate", sql.Date, PODate);
      request.input("DueDate", sql.Date, DueDate); // Added DueDate
      request.input("VendorName", sql.NVarChar, VendorName);
      request.input("ContactNo", sql.NVarChar, ContactNo || null);
      request.input("DeliveryAddress", sql.NVarChar, DeliveryAddress);
      request.input("MaterialWorkDetails", sql.NVarChar, MaterialWorkDetails);
      request.input("Terms", sql.NVarChar, Terms || null);
      request.input("Format", sql.NVarChar, Format);
      request.input("CreatedBy", sql.NVarChar, userEmail);
      request.input("GstNumber", sql.NVarChar, GstNumber || null);

      const poResult = await request.query(`
        INSERT INTO PurchaseOrders (PONumber, PODate, DueDate, VendorName, ContactNo, DeliveryAddress, MaterialWorkDetails, Terms, Format, CreatedBy, GstNumber)
        OUTPUT INSERTED.id, INSERTED.FormattedPOId
        VALUES (@PONumber, @PODate, @DueDate, @VendorName, @ContactNo, @DeliveryAddress, @MaterialWorkDetails, @Terms, @Format, @CreatedBy, @GstNumber)
      `);

      const poId = poResult.recordset[0].id;
      const formattedPOId = poResult.recordset[0].FormattedPOId;

      for (const item of Items) {
        const itemRequest = transaction.request();
        itemRequest.input("POId", sql.Int, poId);
        itemRequest.input("Description", sql.NVarChar, item.description);
        itemRequest.input("Quantity", sql.Int, item.qty);
        itemRequest.input("Unit", sql.NVarChar, item.unit);
        itemRequest.input("Price", sql.Decimal(18, 2), Format === "1" ? item.price : null);
        itemRequest.input("Supply", sql.Decimal(18, 2), Format === "2" ? item.supply : null);
        itemRequest.input("Installation", sql.Decimal(18, 2), Format === "2" ? item.installation : null);
        itemRequest.input("TotalSupply", sql.Decimal(18, 2), Format === "2" ? item.totalSupply : null);
        itemRequest.input("TotalInstallation", sql.Decimal(18, 2), Format === "2" ? item.totalInstallation : null);
        itemRequest.input("Total", sql.Decimal(18, 2), item.total);
        await itemRequest.query(`
          INSERT INTO PurchaseOrderItems (POId, Description, Quantity, Unit, Price, Supply, Installation, TotalSupply, TotalInstallation, Total)
          VALUES (@POId, @Description, @Quantity, @Unit, @Price, @Supply, @Installation, @TotalSupply, @TotalInstallation, @Total)
        `);
      }

      await transaction.commit();

      // Log the create action
      await saveLog(req, "CREATE_PURCHASE_ORDER", "Purchase", {
        poId: formattedPOId,
        PONumber,
        VendorName,
        Format,
        itemCount: Items.length,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
      const cc = reportingManagerEmail ? [userEmail] : []; // CC userEmail only if manager exists

      // Email notification
      const subject = `New Purchase Order Added: ${PONumber}`;
      const description = `New Purchase Order Added: ${PONumber}\nVendor: ${VendorName}\nCreated By: ${createdByName || "N/A"}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(201).json({
        message: "Purchase Order added successfully",
        data: { POId: formattedPOId, CreatedBy: createdByName, ...req.body },
      });
    } catch (error) {
      await transaction.rollback();
      if (error.number === 2627 && error.message.includes("UNIQUE KEY constraint")) {
        await saveLog(req, "CREATE_PURCHASE_ORDER_FAILED", "Purchase", {
          PONumber,
          VendorName,
          error: `Purchase Order with PONumber ${PONumber} already exists`,
        });
        return res.status(400).json({
          message: `Purchase Order with PONumber ${PONumber} already exists`,
          error: error.message,
        });
      }
      if (error.number === 137 && error.message.includes("Must declare the scalar variable")) {
        await saveLog(req, "CREATE_PURCHASE_ORDER_FAILED", "Purchase", {
          PONumber,
          VendorName,
          error: "SQL query error: Missing parameter declaration",
        });
        return res.status(500).json({
          message: "SQL query error: Missing parameter declaration",
          error: error.message,
        });
      }
      throw error;
    }
  } catch (error) {
    await saveLog(req, "CREATE_PURCHASE_ORDER_FAILED", "Purchase", {
      PONumber: req.body.PONumber,
      VendorName: req.body.VendorName,
      error: error.message,
    });
    console.error("Add Purchase Order Error:", {
      message: error.message,
      sqlMessage: error.sqlMessage,
      sqlState: error.sqlState,
      stack: error.stack,
    });
    res.status(500).json({
      message: "Failed to add purchase order",
      error: {
        message: error.message,
        details: error.sqlMessage || error.message,
      },
    });
  }
});

// Check if PONumber exists
router.get("/checkPONumber", async (req, res) => {
  try {
    const { PONumber } = req.query;
    if (!PONumber) {
      await saveLog(req, "CHECK_PONUMBER_FAILED", "Purchase", {
        error: "PONumber is required",
      });
      return res.status(400).json({ message: "PONumber is required" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("PONumber", sql.NVarChar, PONumber)
      .query(`
        SELECT COUNT(*) AS count
        FROM PurchaseOrders
        WHERE PONumber = @PONumber
      `);

    const exists = result.recordset[0].count > 0;

    // Log the check action
    await saveLog(req, "CHECK_PONUMBER", "Purchase", {
      PONumber,
      exists,
    });

    res.status(200).json({ exists });
  } catch (error) {
    await saveLog(req, "CHECK_PONUMBER_FAILED", "Purchase", {
      PONumber: req.query.PONumber,
      error: error.message,
    });
    console.error("Check PONumber Error:", error);
    res.status(500).json({ message: "Failed to check PONumber", error: error.message });
  }
});

// Get Latest Purchase Order Number
router.get("/latestPONumber", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT TOP 1 FormattedPOId
      FROM PurchaseOrders
      ORDER BY id DESC
    `);

    const latestPONumber = result.recordset[0]?.FormattedPOId || null;

    // Log the fetch action
    await saveLog(req, "FETCH_LATEST_PONUMBER", "Purchase", {
      latestPONumber: latestPONumber || "None",
    });

    res.status(200).json({ latestPONumber });
  } catch (error) {
    await saveLog(req, "FETCH_LATEST_PONUMBER_FAILED", "Purchase", {
      error: error.message,
    });
    console.error("Get Latest PO Number Error:", error);
    res.status(500).json({ message: "Failed to fetch latest PO number", error: error.message });
  }
});

// Get All Purchase Orders
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT po.id, po.PONumber, po.PODate, po.DueDate, po.VendorName, po.ContactNo, po.DeliveryAddress,
             po.MaterialWorkDetails, po.Terms, po.Format, po.CreatedBy, po.GstNumber
      FROM PurchaseOrders po
    `);

    const purchaseOrders = result.recordset;

    for (let po of purchaseOrders) {
      const itemsResult = await pool.request()
        .input("POId", sql.Int, po.id)
        .query(`
          SELECT Description, Quantity AS qty, Unit, Price, Supply, Installation, TotalSupply, TotalInstallation, Total
          FROM PurchaseOrderItems
          WHERE POId = @POId
        `);
      po.Items = itemsResult.recordset;
    }

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_PURCHASE_ORDERS", "Purchase", {
      recordCount: purchaseOrders.length,
    });

    res.status(200).json({ message: "Purchase orders fetched successfully", data: purchaseOrders });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_PURCHASE_ORDERS_FAILED", "Purchase", {
      error: error.message,
    });
    console.error("Get All Purchase Orders Error:", error);
    res.status(500).json({ message: "Failed to fetch purchase orders", error: error.message });
  }
});

// Update Purchase Order
router.post("/updatePurchase", async (req, res) => {
  try {
    const {
      id,
      PONumber,
      PODate,
      DueDate, // Added DueDate
      VendorName,
      ContactNo,
      DeliveryAddress,
      MaterialWorkDetails,
      Terms,
      Format,
      CreatedBy,
      Items,
      GstNumber,
    } = req.body;
    console.log("Update payload:", req.body);

    const validationErrors = [];
    if (!id) validationErrors.push("id is required");
    if (!PONumber) validationErrors.push("PONumber is required");
    if (!VendorName) validationErrors.push("VendorName is required");
    if (!DeliveryAddress) validationErrors.push("DeliveryAddress is required");
    if (!MaterialWorkDetails) validationErrors.push("MaterialWorkDetails is required");
    if (!DueDate) validationErrors.push("DueDate is required"); // Added validation for DueDate
    if (!Format || !["1", "2"].includes(Format)) validationErrors.push("Format must be '1' or '2'");
    if (!Items || !Array.isArray(Items) || Items.length === 0) {
      validationErrors.push("Items must be a non-empty array");
    } else {
      Items.forEach((item, index) => {
        if (!item.description) validationErrors.push(`Item ${index + 1}: description is required`);
        if (!item.qty || item.qty <= 0) validationErrors.push(`Item ${index + 1}: qty must be greater than 0`);
        if (!item.unit) validationErrors.push(`Item ${index + 1}: unit is required`);
        if (Format === "1" && (item.price === undefined || item.price < 0)) {
          validationErrors.push(`Item ${index + 1}: price must be provided and non-negative for Format 1`);
        }
        if (Format === "2" && (item.supply === undefined || item.supply < 0)) {
          validationErrors.push(`Item ${index + 1}: supply must be provided and non-negative for Format 2`);
        }
        if (Format === "2" && (item.installation === undefined || item.installation < 0)) {
          validationErrors.push(`Item ${index + 1}: installation must be provided and non-negative for Format 2`);
        }
      });
    }

    if (validationErrors.length > 0) {
      console.log("Validation errors:", validationErrors);
      await saveLog(req, "UPDATE_PURCHASE_ORDER_FAILED", "Purchase", {
        id,
        PONumber,
        VendorName,
        errors: validationErrors,
      });
      return res.status(400).json({ message: "Validation failed", errors: validationErrors });
    }

    const userEmail = CreatedBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      await transaction
        .request()
        .input("id", sql.Int, id)
        .input("PONumber", sql.NVarChar, PONumber)
        .input("PODate", sql.Date, PODate)
        .input("DueDate", sql.Date, DueDate) // Added DueDate
        .input("VendorName", sql.NVarChar, VendorName)
        .input("ContactNo", sql.NVarChar, ContactNo || null)
        .input("DeliveryAddress", sql.NVarChar, DeliveryAddress)
        .input("MaterialWorkDetails", sql.NVarChar, MaterialWorkDetails)
        .input("Terms", sql.NVarChar, Terms || null)
        .input("Format", sql.NVarChar, Format)
        .input("CreatedBy", sql.NVarChar, userEmail)
        .input("GstNumber", sql.NVarChar, GstNumber || null)
        .query(`
          UPDATE PurchaseOrders
          SET PONumber = @PONumber, PODate = @PODate, DueDate = @DueDate, VendorName = @VendorName, ContactNo = @ContactNo,
              DeliveryAddress = @DeliveryAddress, MaterialWorkDetails = @MaterialWorkDetails, Terms = @Terms,
              Format = @Format, CreatedBy = @CreatedBy, GstNumber = @GstNumber
          WHERE id = @id
        `);

      await transaction
        .request()
        .input("POId", sql.Int, id)
        .query(`
          DELETE FROM PurchaseOrderItems
          WHERE POId = @POId
        `);

      for (const item of Items) {
        await transaction
          .request()
          .input("POId", sql.Int, id)
          .input("Description", sql.NVarChar, item.description)
          .input("Quantity", sql.Int, item.qty)
          .input("Unit", sql.NVarChar, item.unit)
          .input("Price", sql.Decimal(18, 2), Format === "1" ? item.price : null)
          .input("Supply", sql.Decimal(18, 2), Format === "2" ? item.supply : null)
          .input("Installation", sql.Decimal(18, 2), Format === "2" ? item.installation : null)
          .input("TotalSupply", sql.Decimal(18, 2), Format === "2" ? item.totalSupply : null)
          .input("TotalInstallation", sql.Decimal(18, 2), Format === "2" ? item.totalInstallation : null)
          .input("Total", sql.Decimal(18, 2), item.total)
          .query(`
            INSERT INTO PurchaseOrderItems (POId, Description, Quantity, Unit, Price, Supply, Installation, TotalSupply, TotalInstallation, Total)
            VALUES (@POId, @Description, @Quantity, @Unit, @Price, @Supply, @Installation, @TotalSupply, @TotalInstallation, @Total)
          `);
      }

      await transaction.commit();

      // Log the update action
      await saveLog(req, "UPDATE_PURCHASE_ORDER", "Purchase", {
        id,
        PONumber,
        VendorName,
        Format,
        itemCount: Items.length,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
      const cc = reportingManagerEmail ? [userEmail] : []; // CC userEmail only if manager exists

      // Email notification
      const subject = `Purchase Order Updated: ${PONumber}`;
      const description = `Purchase Order Updated: ${PONumber}\nVendor: ${VendorName}\nUpdated By: ${createdByName || "N/A"}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(200).json({ message: "Purchase Order updated successfully" });
    } catch (error) {
      await transaction.rollback();
      if (error.number === 2627 && error.message.includes("UNIQUE KEY constraint")) {
        await saveLog(req, "UPDATE_PURCHASE_ORDER_FAILED", "Purchase", {
          id,
          PONumber,
          VendorName,
          error: `Purchase Order with PONumber ${PONumber} already exists`,
        });
        return res.status(400).json({
          message: `Purchase Order with PONumber ${PONumber} already exists`,
          error: error.message,
        });
      }
      throw error;
    }
  } catch (error) {
    await saveLog(req, "UPDATE_PURCHASE_ORDER_FAILED", "Purchase", {
      id: req.body.id,
      PONumber: req.body.PONumber,
      VendorName: req.body.VendorName,
      error: error.message,
    });
    console.error("Update Purchase Order Error:", error);
    res.status(500).json({ message: "Failed to update purchase order", error: error.message });
  }
});

// Delete Purchase Order
router.post("/deletePurchase", async (req, res) => {
  try {
    const { id } = req.body;
    if (!id) {
      await saveLog(req, "DELETE_PURCHASE_ORDER_FAILED", "Purchase", {
        error: "id is required",
      });
      return res.status(400).json({ message: "id is required" });
    }

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      const poResult = await transaction
        .request()
        .input("id", sql.Int, id)
        .query(`
          SELECT PONumber, VendorName, CreatedBy
          FROM PurchaseOrders
          WHERE id = @id
        `);

      if (!poResult.recordset[0]) {
        await transaction.rollback();
        await saveLog(req, "DELETE_PURCHASE_ORDER", "Purchase", {
          id,
          found: false,
        });
        return res.status(404).json({ message: "Purchase Order not found" });
      }

      const { PONumber, VendorName, CreatedBy } = poResult.recordset[0];
      const createdByName = getCreatedByName(CreatedBy);

      await transaction
        .request()
        .input("POId", sql.Int, id)
        .query(`
          DELETE FROM PurchaseOrderItems
          WHERE POId = @POId
        `);

      await transaction
        .request()
        .input("id", sql.Int, id)
        .query(`
          DELETE FROM PurchaseOrders
          WHERE id = @id
        `);

      await transaction.commit();

      // Log the delete action
      await saveLog(req, "DELETE_PURCHASE_ORDER", "Purchase", {
        id,
        PONumber,
        VendorName,
        found: true,
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(CreatedBy, pool);
      const to = reportingManagerEmail || CreatedBy; // Fallback to CreatedBy if no manager
      const cc = reportingManagerEmail ? [CreatedBy] : []; // CC CreatedBy only if manager exists

      // Email notification
      const subject = `Purchase Order Deleted: ${PONumber}`;
      const description = `Purchase Order Deleted: ${PONumber}\nVendor: ${VendorName}\nDeleted By: ${createdByName || "N/A"}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      res.status(200).json({ message: "Purchase Order deleted successfully" });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    await saveLog(req, "DELETE_PURCHASE_ORDER_FAILED", "Purchase", {
      id: req.body.id,
      error: error.message,
    });
    console.error("Delete Purchase Order Error:", error);
    res.status(500).json({ message: "Failed to delete purchase order", error: error.message });
  }
});

module.exports = router;