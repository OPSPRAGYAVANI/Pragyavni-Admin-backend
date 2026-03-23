const express = require("express");
const poolPromise = require("../models/StockInward");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const sql = require("mssql");
const { saveLog } = require("../utils/logs");
const multer = require("multer");
const path = require("path");
const fs = require("fs");

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, "../uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, `${uniqueSuffix}-${file.originalname}`);
  }
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/png', 'image/jpg', 'image/jpeg', 'application/pdf'];
    if (!allowedTypes.includes(file.mimetype)) {
      return cb(new Error('Invalid file type. Only PNG, JPG, JPEG, and PDF are allowed.'));
    }
    if (file.size > 5 * 1024 * 1024) {
      return cb(new Error('File size exceeds 5MB limit.'));
    }
    cb(null, true);
  }
});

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

// Add a new stock inward
router.post("/addStockInward", upload.fields([
  { name: 'uploadInvoice', maxCount: 1 },
  { name: 'itemPics', maxCount: 10 } // Assuming max 10 items for simplicity
]), async (req, res) => {
  try {
    const {
      VendorName,
      GSTOption,
      Invoice,
      InvoiceDate,
      CreatedBy,
      Items
    } = req.body;

    console.log("Received payload:", req.body);

    // Parse Items if it's a string
    const itemsArray = typeof Items === 'string' ? JSON.parse(Items) : Items;

    if (!VendorName || !Invoice || !InvoiceDate || !itemsArray) {
      await saveLog(req, "CREATE_STOCK_INWARD_FAILED", "StockInward", {
        Invoice,
        VendorName,
        error: "Missing required fields"
      });
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    if (GSTOption === 'withGST' && !req.files['uploadInvoice']) {
      await saveLog(req, "CREATE_STOCK_INWARD_FAILED", "StockInward", {
        Invoice,
        VendorName,
        error: "UploadInvoice is required for GST option"
      });
      return res.status(400).json({ message: "UploadInvoice is required for GST option" });
    }

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    // Handle file uploads
    const uploadInvoice = req.files['uploadInvoice'] ? req.files['uploadInvoice'][0].filename : null;
    const itemPics = req.files['itemPics'] || [];
    const updatedItems = itemsArray.map((item, index) => ({
      ...item,
      ItemPic: itemPics[index] ? itemPics[index].filename : item.ItemPic || null
    }));

    const itemsString = JSON.stringify(updatedItems);

    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");

    const result = await pool
      .request()
      .input("VendorName", VendorName)
      .input("GSTOption", GSTOption)
      .input("UploadInvoice", uploadInvoice)
      .input("Invoice", Invoice)
      .input("InvoiceDate", InvoiceDate)
      .input("CreatedBy", userEmail)
      .input("Items", itemsString)
      .query(`
        INSERT INTO stocks_inwards (VendorName, GSTOption, UploadInvoice, Invoice, InvoiceDate, CreatedBy, Items)
        OUTPUT INSERTED.id
        VALUES (@VendorName, @GSTOption, @UploadInvoice, @Invoice, @InvoiceDate, @CreatedBy, @Items)
      `);

    await saveLog(req, "CREATE_STOCK_INWARD", "StockInward", {
      id: result.recordset[0].id,
      Invoice,
      VendorName
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const subject = `New Stock Inward Added: ${Invoice}`;
      const description = `Vendor Name: ${VendorName || 'N/A'}\nInvoice No: ${Invoice || 'N/A'}\nInvoice Date: ${InvoiceDate || 'N/A'}\nCreated By: ${createdByName || 'N/A'}\nStock Inward ID: ${result.recordset[0].id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "StockInward", {
        id: result.recordset[0].id,
        Invoice,
        error: emailError.message
      });
    }

    res.status(201).json({
      message: "Stock Inward added successfully!",
      data: { id: result.recordset[0].id, CreatedBy: userEmail, VendorName, GSTOption, UploadInvoice: uploadInvoice, Invoice, InvoiceDate, Items: updatedItems }
    });
  } catch (error) {
    await saveLog(req, "CREATE_STOCK_INWARD_FAILED", "StockInward", {
      Invoice: req.body.Invoice,
      VendorName: req.body.VendorName,
      error: error.message
    });
    console.error("Error adding stock inward:", error);
    res.status(500).json({ message: "Failed to add stock inward", error: error.message });
  }
});

// Get all stock inwards
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");
    const result = await pool.request().query("SELECT * FROM stocks_inwards");
    const parsedStockInwards = result.recordset.map((s) => ({
      ...s,
      Items: JSON.parse(s.Items)
    }));

    await saveLog(req, "FETCH_ALL_STOCK_INWARDS", "StockInward", {
      recordCount: result.recordset.length
    });

    res.status(200).json({ data: parsedStockInwards });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_STOCK_INWARDS_FAILED", "StockInward", {
      error: error.message
    });
    console.error("Error fetching stock inwards:", error);
    res.status(500).json({ message: "Failed to fetch stock inwards", error: error.message });
  }
});

// Get stock inward by vendor name
router.get("/vendor/:vendorName", async (req, res) => {
  try {
    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");
    const result = await pool
      .request()
      .input("vendorName", req.params.vendorName)
      .query("SELECT * FROM stocks_inwards WHERE VendorName = @vendorName");

    if (result.recordset.length === 0) {
      await saveLog(req, "FETCH_STOCK_INWARDS_BY_VENDOR", "StockInward", {
        vendorName: req.params.vendorName,
        found: false
      });
      return res.status(404).json({ message: "No stock inwards found for this vendor" });
    }

    const parsedRows = result.recordset.map((r) => ({
      ...r,
      Items: JSON.parse(r.Items)
    }));

    await saveLog(req, "FETCH_STOCK_INWARDS_BY_VENDOR", "StockInward", {
      vendorName: req.params.vendorName,
      recordCount: result.recordset.length,
      found: true
    });

    res.status(200).json({ data: parsedRows });
  } catch (error) {
    await saveLog(req, "FETCH_STOCK_INWARDS_BY_VENDOR_FAILED", "StockInward", {
      vendorName: req.params.vendorName,
      error: error.message
    });
    console.error("Error fetching stock inwards for vendor:", error);
    res.status(500).json({ message: "Failed to fetch stock inwards", error: error.message });
  }
});

// Update a stock inward
router.post("/updateStockInward", upload.fields([
  { name: 'uploadInvoice', maxCount: 1 },
  { name: 'itemPics', maxCount: 10 }
]), async (req, res) => {
  try {
    const {
      id,
      VendorName,
      GSTOption,
      Invoice,
      InvoiceDate,
      CreatedBy,
      Items
    } = req.body;

    if (!id) {
      await saveLog(req, "UPDATE_STOCK_INWARD_FAILED", "StockInward", {
        id,
        error: "Stock Inward ID is required"
      });
      return res.status(400).json({ message: "Stock Inward ID is required" });
    }

    if (!VendorName || !Invoice || !InvoiceDate || !Items) {
      await saveLog(req, "UPDATE_STOCK_INWARD_FAILED", "StockInward", {
        id,
        Invoice,
        VendorName,
        error: "Missing required fields"
      });
      return res.status(400).json({ message: "Missing required fields" });
    }

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    // Parse Items if it's a string
    const itemsArray = typeof Items === 'string' ? JSON.parse(Items) : Items;

    // Handle file uploads
    const uploadInvoice = req.files['uploadInvoice'] ? req.files['uploadInvoice'][0].filename : req.body.UploadInvoice || null;
    const itemPics = req.files['itemPics'] || [];
    const updatedItems = itemsArray.map((item, index) => ({
      ...item,
      ItemPic: itemPics[index] ? itemPics[index].filename : item.ItemPic || null
    }));

    const itemsString = JSON.stringify(updatedItems);

    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");

    const result = await pool
      .request()
      .input("id", id)
      .input("VendorName", VendorName)
      .input("GSTOption", GSTOption)
      .input("UploadInvoice", uploadInvoice)
      .input("Invoice", Invoice)
      .input("InvoiceDate", InvoiceDate)
      .input("CreatedBy", userEmail)
      .input("Items", itemsString)
      .query(`
        UPDATE stocks_inwards 
        SET VendorName = @VendorName, 
            GSTOption = @GSTOption, 
            UploadInvoice = @UploadInvoice, 
            Invoice = @Invoice, 
            InvoiceDate = @InvoiceDate, 
            CreatedBy = @CreatedBy, 
            Items = @Items
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_STOCK_INWARD", "StockInward", {
        id,
        found: false
      });
      return res.status(404).json({ message: "Stock Inward not found" });
    }

    await saveLog(req, "UPDATE_STOCK_INWARD", "StockInward", {
      id,
      Invoice,
      VendorName,
      found: true
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const subject = `Stock Inward Updated: ${Invoice}`;
      const description = `Vendor Name: ${VendorName || 'N/A'}\nInvoice No: ${Invoice || 'N/A'}\nInvoice Date: ${InvoiceDate || 'N/A'}\nUpdated By: ${createdByName || 'N/A'}\nStock Inward ID: ${id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "StockInward", {
        id,
        Invoice,
        error: emailError.message
      });
    }

    res.status(200).json({
      message: "Stock Inward updated successfully!",
      data: { id, CreatedBy: userEmail, VendorName, GSTOption, UploadInvoice: uploadInvoice, Invoice, InvoiceDate, Items: updatedItems }
    });
  } catch (error) {
    await saveLog(req, "UPDATE_STOCK_INWARD_FAILED", "StockInward", {
      id: req.body.id,
      Invoice: req.body.Invoice,
      VendorName: req.body.VendorName,
      error: error.message
    });
    console.error("Error updating stock inward:", error);
    res.status(500).json({ 
      message: "Failed to update stock inward", 
      error: error.message 
    });
  }
});

// Delete a stock inward
router.post("/deleteStockInward", async (req, res) => {
  try {
    const { id } = req.body;

    if (!id) {
      await saveLog(req, "DELETE_STOCK_INWARD_FAILED", "StockInward", {
        id,
        error: "Stock Inward ID is required"
      });
      return res.status(400).json({ message: "Stock Inward ID is required" });
    }

    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");

    const stockInwardResult = await pool
      .request()
      .input("id", id)
      .query(`
        SELECT VendorName, Invoice, InvoiceDate, CreatedBy
        FROM stocks_inwards
        WHERE id = @id
      `);

    if (stockInwardResult.recordset.length === 0) {
      await saveLog(req, "DELETE_STOCK_INWARD", "StockInward", {
        id,
        found: false
      });
      return res.status(404).json({ message: "Stock Inward not found" });
    }

    const { VendorName, Invoice, InvoiceDate, CreatedBy } = stockInwardResult.recordset[0];
    const createdByName = getCreatedByName(CreatedBy);

    const result = await pool
      .request()
      .input("id", id)
      .query("DELETE FROM stocks_inwards WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_STOCK_INWARD", "StockInward", {
        id,
        found: false
      });
      return res.status(404).json({ message: "Stock Inward not found" });
    }

    await saveLog(req, "DELETE_STOCK_INWARD", "StockInward", {
      id,
      Invoice,
      VendorName,
      found: true
    });

    const reportingManagerEmail = await getReportingManagerEmail(CreatedBy, pool);
    const to = reportingManagerEmail || CreatedBy;
    const cc = reportingManagerEmail ? [CreatedBy] : [];

    try {
      const subject = `Stock Inward Deleted: ${Invoice}`;
      const description = `Vendor Name: ${VendorName || 'N/A'}\nInvoice No: ${Invoice || 'N/A'}\nInvoice Date: ${InvoiceDate || 'N/A'}\nDeleted By: ${createdByName || 'N/A'}\nStock Inward ID: ${id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "StockInward", {
        id,
        Invoice,
        error: emailError.message
      });
    }

    res.status(200).json({ message: "Stock Inward deleted successfully!" });
  } catch (error) {
    await saveLog(req, "DELETE_STOCK_INWARD_FAILED", "StockInward", {
      id: req.body.id,
      error: error.message
    });
    console.error("Error deleting stock inward:", error);
    res.status(500).json({ message: "Failed to delete stock inward", error: error.message });
  }
});

// Get the latest ItemCode for auto-generation
router.get("/latestItemCode", async (req, res) => {
  try {
    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");
    const result = await pool
      .request()
      .query("SELECT TOP 1 Items FROM stocks_inwards ORDER BY id DESC");

    await saveLog(req, "FETCH_LATEST_ITEM_CODE", "StockInward", {
      found: result.recordset.length > 0
    });

    if (result.recordset.length === 0) {
      return res.status(200).json({ latestItemCode: 'ITEM0001' });
    }

    const items = JSON.parse(result.recordset[0].Items);
    const latestItemCode = items && items.length > 0 ? items[0].ItemCode : 'ITEM0001';
    res.status(200).json({ latestItemCode });
  } catch (error) {
    await saveLog(req, "FETCH_LATEST_ITEM_CODE_FAILED", "StockInward", {
      error: error.message
    });
    console.error("Error fetching latest item code:", error);
    res.status(500).json({ message: "Failed to fetch latest item code", error: error.message });
  }
});

module.exports = router;