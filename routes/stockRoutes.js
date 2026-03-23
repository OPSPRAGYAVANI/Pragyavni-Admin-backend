const express = require("express");
const sql = require("mssql");
const multer = require("multer");
const path = require("path");
const cors = require("cors");
const fs = require("fs");
const poolPromise = require("../models/stock"); // Assuming this is the correct pool for both inward and outward
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");

const router = express.Router();

// Multer configuration for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, "../Uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, `${uniqueSuffix}-${file.originalname}`);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = ["image/png", "image/jpg", "image/jpeg", "application/pdf"];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error("Only PNG, JPG, JPEG, and PDF files are allowed"), false);
  }
};

// Create upload middleware for stock outward
const uploadOutward = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // Limit file size to 5MB
}).fields([{ name: "ItemPic", maxCount: 1 }]);

// Create upload middleware for stock inward
const uploadInward = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // Limit file size to 5MB
}).fields([
  { name: "uploadInvoice", maxCount: 1 },
  { name: "itemPics", maxCount: 10 },
]);

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return "N/A";
  return email.split("@")[0].toUpperCase();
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
router.post("/addStockInward", uploadInward, async (req, res) => {
  try {
    const { VendorName, GSTOption, Invoice, InvoiceDate, CreatedBy, Items } = req.body;

    console.log("Received payload:", req.body);

    // Parse Items if it's a string
    const itemsArray = typeof Items === "string" ? JSON.parse(Items) : Items;

    if (!VendorName || !Invoice || !InvoiceDate || !itemsArray) {
      await saveLog(req, "CREATE_STOCK_INWARD_FAILED", "StockInward", {
        Invoice,
        VendorName,
        error: "Missing required fields",
      });
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    if (GSTOption === "withGST" && !req.files["uploadInvoice"]) {
      await saveLog(req, "CREATE_STOCK_INWARD_FAILED", "StockInward", {
        Invoice,
        VendorName,
        error: "UploadInvoice is required for GST option",
      });
      return res.status(400).json({ message: "UploadInvoice is required for GST option" });
    }

    const userEmail = CreatedBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    // Handle file uploads
    const uploadInvoice = req.files["uploadInvoice"] ? req.files["uploadInvoice"][0].filename : null;
    const itemPics = req.files["itemPics"] || [];
    const updatedItems = itemsArray.map((item, index) => ({
      ...item,
      ItemPic: itemPics[index] ? itemPics[index].filename : item.ItemPic || null,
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
      VendorName,
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const subject = `New Stock Inward Added: ${Invoice}`;
      const description = `Vendor Name: ${VendorName || "N/A"}\nInvoice No: ${Invoice || "N/A"}\nInvoice Date: ${InvoiceDate || "N/A"}\nCreated By: ${createdByName || "N/A"}\nStock Inward ID: ${result.recordset[0].id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "StockInward", {
        id: result.recordset[0].id,
        Invoice,
        error: emailError.message,
      });
    }

    res.status(201).json({
      message: "Stock Inward added successfully!",
      data: { id: result.recordset[0].id, CreatedBy: userEmail, VendorName, GSTOption, UploadInvoice: uploadInvoice, Invoice, InvoiceDate, Items: updatedItems },
    });
  } catch (error) {
    await saveLog(req, "CREATE_STOCK_INWARD_FAILED", "StockInward", {
      Invoice: req.body.Invoice,
      VendorName: req.body.VendorName,
      error: error.message,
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
      Items: JSON.parse(s.Items),
    }));

    await saveLog(req, "FETCH_ALL_STOCK_INWARDS", "StockInward", {
      recordCount: result.recordset.length,
    });

    res.status(200).json({ data: parsedStockInwards });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_STOCK_INWARDS_FAILED", "StockInward", {
      error: error.message,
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
        found: false,
      });
      return res.status(404).json({ message: "No stock inwards found for this vendor" });
    }

    const parsedRows = result.recordset.map((r) => ({
      ...r,
      Items: JSON.parse(r.Items),
    }));

    await saveLog(req, "FETCH_STOCK_INWARDS_BY_VENDOR", "StockInward", {
      vendorName: req.params.vendorName,
      recordCount: result.recordset.length,
      found: true,
    });

    res.status(200).json({ data: parsedRows });
  } catch (error) {
    await saveLog(req, "FETCH_STOCK_INWARDS_BY_VENDOR_FAILED", "StockInward", {
      vendorName: req.params.vendorName,
      error: error.message,
    });
    console.error("Error fetching stock inwards for vendor:", error);
    res.status(500).json({ message: "Failed to fetch stock inwards", error: error.message });
  }
});

// Update a stock inward
router.post("/updateStockInward", uploadInward, async (req, res) => {
  try {
    const { id, VendorName, GSTOption, Invoice, InvoiceDate, CreatedBy, Items } = req.body;

    if (!id) {
      await saveLog(req, "UPDATE_STOCK_INWARD_FAILED", "StockInward", {
        id,
        error: "Stock Inward ID is required",
      });
      return res.status(400).json({ message: "Stock Inward ID is required" });
    }

    if (!VendorName || !Invoice || !InvoiceDate || !Items) {
      await saveLog(req, "UPDATE_STOCK_INWARD_FAILED", "StockInward", {
        id,
        Invoice,
        VendorName,
        error: "Missing required fields",
      });
      return res.status(400).json({ message: "Missing required fields" });
    }

    const userEmail = CreatedBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    // Parse Items if it's a string
    const itemsArray = typeof Items === "string" ? JSON.parse(Items) : Items;

    // Handle file uploads
    const uploadInvoice = req.files["uploadInvoice"] ? req.files["uploadInvoice"][0].filename : req.body.UploadInvoice || null;
    const itemPics = req.files["itemPics"] || [];
    const updatedItems = itemsArray.map((item, index) => ({
      ...item,
      ItemPic: itemPics[index] ? itemPics[index].filename : item.ItemPic || null,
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
        found: false,
      });
      return res.status(404).json({ message: "Stock Inward not found" });
    }

    await saveLog(req, "UPDATE_STOCK_INWARD", "StockInward", {
      id,
      Invoice,
      VendorName,
      found: true,
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const subject = `Stock Inward Updated: ${Invoice}`;
      const description = `Vendor Name: ${VendorName || "N/A"}\nInvoice No: ${Invoice || "N/A"}\nInvoice Date: ${InvoiceDate || "N/A"}\nUpdated By: ${createdByName || "N/A"}\nStock Inward ID: ${id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "StockInward", {
        id,
        Invoice,
        error: emailError.message,
      });
    }

    res.status(200).json({
      message: "Stock Inward updated successfully!",
      data: { id, CreatedBy: userEmail, VendorName, GSTOption, UploadInvoice: uploadInvoice, Invoice, InvoiceDate, Items: updatedItems },
    });
  } catch (error) {
    await saveLog(req, "UPDATE_STOCK_INWARD_FAILED", "StockInward", {
      id: req.body.id,
      Invoice: req.body.Invoice,
      VendorName: req.body.VendorName,
      error: error.message,
    });
    console.error("Error updating stock inward:", error);
    res.status(500).json({ message: "Failed to update stock inward", error: error.message });
  }
});

// Delete a stock inward
router.post("/deleteStockInward", async (req, res) => {
  try {
    const { id } = req.body;

    if (!id) {
      await saveLog(req, "DELETE_STOCK_INWARD_FAILED", "StockInward", {
        id,
        error: "Stock Inward ID is required",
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
        found: false,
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
        found: false,
      });
      return res.status(404).json({ message: "Stock Inward not found" });
    }

    await saveLog(req, "DELETE_STOCK_INWARD", "StockInward", {
      id,
      Invoice,
      VendorName,
      found: true,
    });

    const reportingManagerEmail = await getReportingManagerEmail(CreatedBy, pool);
    const to = reportingManagerEmail || CreatedBy;
    const cc = reportingManagerEmail ? [CreatedBy] : [];

    try {
      const subject = `Stock Inward Deleted: ${Invoice}`;
      const description = `Vendor Name: ${VendorName || "N/A"}\nInvoice No: ${Invoice || "N/A"}\nInvoice Date: ${InvoiceDate || "N/A"}\nDeleted By: ${createdByName || "N/A"}\nStock Inward ID: ${id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "StockInward", {
        id,
        Invoice,
        error: emailError.message,
      });
    }

    res.status(200).json({ message: "Stock Inward deleted successfully!" });
  } catch (error) {
    await saveLog(req, "DELETE_STOCK_INWARD_FAILED", "StockInward", {
      id: req.body.id,
      error: error.message,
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
    const result = await pool.request().query("SELECT TOP 1 Items FROM stocks_inwards ORDER BY id DESC");

    await saveLog(req, "FETCH_LATEST_ITEM_CODE", "StockInward", {
      found: result.recordset.length > 0,
    });

    if (result.recordset.length === 0) {
      return res.status(200).json({ latestItemCode: "ITEM0001" });
    }

    const items = JSON.parse(result.recordset[0].Items);
    const latestItemCode = items && items.length > 0 ? items[0].ItemCode : "ITEM0001";
    res.status(200).json({ latestItemCode });
  } catch (error) {
    await saveLog(req, "FETCH_LATEST_ITEM_CODE_FAILED", "StockInward", {
      error: error.message,
    });
    console.error("Error fetching latest item code:", error);
    res.status(500).json({ message: "Failed to fetch latest item code", error: error.message });
  }
});







// Add Stock Outward
// Add Stock Outward
router.post("/addstockoutward", uploadOutward, async (req, res) => {
  try {
    const { ProjectID, WorkLocation, ItemDescription, ItemCode, ItemQty, ItemSN, TransportMode, createdBy } = req.body;
    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);
    const itemPicPath = req.files && req.files["ItemPic"] ? `/Uploads/${req.files["ItemPic"][0].filename}` : null;

    // Validate required fields
    if (!ProjectID || !WorkLocation || !ItemDescription || !ItemCode || !ItemQty || !ItemSN || !TransportMode || !createdBy) {
      const missingFields = [];
      if (!ProjectID) missingFields.push("ProjectID");
      if (!WorkLocation) missingFields.push("WorkLocation");
      if (!ItemDescription) missingFields.push("ItemDescription");
      if (!ItemCode) missingFields.push("ItemCode");
      if (!ItemQty) missingFields.push("ItemQty");
      if (!ItemSN) missingFields.push("ItemSN");
      if (!TransportMode) missingFields.push("TransportMode");
      if (!createdBy) missingFields.push("createdBy");
      return res.status(400).json({ message: `Missing required fields: ${missingFields.join(", ")}` });
    }

    // Validate ItemQty is a positive integer
    const outwardQty = parseInt(ItemQty);
    if (isNaN(outwardQty) || outwardQty <= 0) {
      return res.status(400).json({ message: "ItemQty must be a positive integer" });
    }

    // Validate ItemSN as comma-separated values
    const outwardSerialNumbers = ItemSN.split(",").map((sn) => sn.trim()).filter((sn) => sn);
    if (outwardSerialNumbers.length === 0) {
      return res.status(400).json({ message: "At least one valid serial number is required" });
    }

    if (outwardSerialNumbers.length !== outwardQty) {
      return res.status(400).json({ message: "Number of serial numbers must match the ItemQty" });
    }

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);

    try {
      await transaction.begin();

      // Fetch stock_inwards records
      const inwardResult = await transaction
        .request()
        .query("SELECT id, Items FROM stocks_inwards");

      if (inwardResult.recordset.length === 0) {
        await transaction.rollback();
        return res.status(404).json({ message: `No stock found in stocks_inwards` });
      }

      // Find matching item in stocks_inwards
      let matchingInward = null;
      let matchingItem = null;
      let inwardId = null;

      for (const record of inwardResult.recordset) {
        const items = JSON.parse(record.Items || '[]');
        const item = items.find(i => i.ItemCode === ItemCode);
        if (item) {
          const availableQty = parseInt(item.Unit) || 0;
          const inwardSerialNumbers = item.SerialNo ? item.SerialNo.split(",").map(sn => sn.trim()).filter(sn => sn) : [];

          // Check if quantity is sufficient and serial numbers are a subset
          if (
            availableQty >= outwardQty &&
            outwardSerialNumbers.every(sn => inwardSerialNumbers.includes(sn))
          ) {
            matchingInward = record;
            matchingItem = item;
            inwardId = record.id;
            break;
          }
        }
      }

      if (!matchingInward || !matchingItem) {
        await transaction.rollback();
        return res.status(400).json({
          message: `No stock inward record found with sufficient quantity and matching serial numbers for ItemCode: ${ItemCode}`,
        });
      }

      // Update the matching item in the Items array
      const updatedItems = JSON.parse(matchingInward.Items || '[]').map(item => {
        if (item.ItemCode === ItemCode) {
          const updatedQty = parseInt(item.Unit) - outwardQty;
          const remainingSerialNumbers = item.SerialNo
            ? item.SerialNo.split(",")
                .map(sn => sn.trim())
                .filter(sn => !outwardSerialNumbers.includes(sn))
                .join(",")
            : "";
          return {
            ...item,
            Unit: updatedQty.toString(),
            SerialNo: remainingSerialNumbers,
          };
        }
        return item;
      });

      // Update stocks_inwards with new Items JSON
      await transaction
        .request()
        .input("id", sql.Int, inwardId)
        .input("Items", sql.NVarChar, JSON.stringify(updatedItems))
        .query(`
          UPDATE stocks_inwards
          SET Items = @Items
          WHERE id = @id
        `);

      // Insert stock outward record
      const result = await transaction
        .request()
        .input("ProjectID", sql.NVarChar, ProjectID)
        .input("WorkLocation", sql.NVarChar, WorkLocation)
        .input("ItemDescription", sql.NVarChar, ItemDescription)
        .input("ItemCode", sql.NVarChar, ItemCode)
        .input("ItemQty", sql.Int, outwardQty)
        .input("ItemSN", sql.NVarChar, ItemSN)
        .input("TransportMode", sql.NVarChar, TransportMode)
        .input("ItemPic", sql.NVarChar, itemPicPath)
        .input("OutwardBy", sql.NVarChar, createdByName)
        .input("CreatedBy", sql.NVarChar, userEmail)
        .query(`
          INSERT INTO stock_outward (ProjectID, WorkLocation, ItemDescription, ItemCode, ItemQty, ItemSN, TransportMode, ItemPic, OutwardBy, CreatedBy)
          OUTPUT INSERTED.id AS StockOutwardID
          VALUES (@ProjectID, @WorkLocation, @ItemDescription, @ItemCode, @ItemQty, @ItemSN, @TransportMode, @ItemPic, @OutwardBy, @CreatedBy)
        `);

      const stockOutwardID = result.recordset[0].StockOutwardID;

      await transaction.commit();

      // Log the create action
      await saveLog(req, "CREATE_STOCK_OUTWARD", "StockOutward", {
        stockOutwardID,
        ItemDescription,
        ItemCode,
        ItemSN,
        ItemQty: outwardQty,
        ItemPic: itemPicPath,
        updatedInward: {
          stockInwardID: inwardId,
          newItems: JSON.stringify(updatedItems),
        },
      });

      // Prepare email recipients
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      const to = reportingManagerEmail || userEmail;
      const cc = reportingManagerEmail ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"] : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

      // Email notification
      const subject = `New Stock Outward Added: ${ItemDescription} by ${createdByName}`;
      const description = `New Stock Outward Added: ${ItemDescription}\nCreated By: ${createdByName || "N/A"}\nStock Outward ID: SOUT${stockOutwardID}\nSerial Numbers: ${ItemSN}\nQuantity: ${outwardQty}\nImage: ${itemPicPath || "None"}\nUpdated Inward Stock: ItemCode ${ItemCode}, New Quantity: ${parseInt(matchingItem.Unit) - outwardQty}, Remaining Serial Numbers: ${updatedItems.find(i => i.ItemCode === ItemCode).SerialNo || "None"}`;
      await sendEmailNotification(to, cc, subject, description).catch((err) => {
        console.error("Email notification failed:", err);
        saveLog(req, "EMAIL_NOTIFICATION_FAILED", "StockOutward", {
          stockOutwardID,
          error: err.message,
        });
      });

      res.status(201).json({
        message: "Stock Outward added successfully",
        data: { StockOutwardID: stockOutwardID, CreatedBy: createdByName, ItemPic: itemPicPath, ...req.body },
      });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    await saveLog(req, "CREATE_STOCK_OUTWARD_FAILED", "StockOutward", {
      ItemDescription: req.body.ItemDescription,
      ItemCode: req.body.ItemCode,
      ItemSN: req.body.ItemSN,
      ItemQty: req.body.ItemQty,
      ItemPic: req.files && req.files["ItemPic"] ? `/Uploads/${req.files["ItemPic"][0].filename}` : null,
      error: error.message,
    });
    console.error("Add Stock Outward Error:", error);
    res.status(500).json({ message: "Failed to add stock outward", error: error.message });
  }
});






// Get all Stock Outward
router.get("/getAllOutward", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM stock_outward");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_STOCK_OUTWARD", "StockOutward", {
      recordCount: data.length,
    });

    res.status(200).json({ message: "Stock Outward fetched successfully", data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_STOCK_OUTWARD_FAILED", "StockOutward", {
      error: error.message,
    });
    console.error("Get All Stock Outward Error:", error);
    res.status(500).json({ message: "Failed to fetch stock outward", error: error.message });
  }
});

// Delete Stock Inward
router.post("/deleteInward/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch stock inward details before deletion
    const stockResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT ItemName, FormattedStockInwardId, ItemPic FROM stock_inward WHERE id = @id");

    if (stockResult.recordset.length === 0) {
      await saveLog(req, "DELETE_STOCK_INWARD", "StockInward", {
        stockInwardID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Stock Inward not found" });
    }

    const { ItemName, FormattedStockInwardId, ItemPic } = stockResult.recordset[0];

    // Perform deletion
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM stock_inward WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_STOCK_INWARD", "StockInward", {
        stockInwardID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Stock Inward not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_STOCK_INWARD", "StockInward", {
      stockInwardID: req.params.id,
      ItemName,
      FormattedStockInwardId,
      ItemPic,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"] : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

    // Email notification
    const subject = `Stock Inward Deleted: ${ItemName} by ${createdByName}`;
    const description = `Stock Inward Deleted: ${ItemName}\nDeleted By: ${createdByName || "N/A"}\nStock Inward ID: ${FormattedStockInwardId}\nImage: ${ItemPic || "None"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
      // Log the email failure
      saveLog(req, "EMAIL_NOTIFICATION_FAILED", "StockInward", {
        stockInwardID: req.params.id,
        error: err.message,
      });
    });

    res.status(200).json({ message: "Stock Inward deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_STOCK_INWARD_FAILED", "StockInward", {
      stockInwardID: req.params.id,
      error: error.message,
    });
    console.error("Delete Stock Inward Error:", error);
    res.status(500).json({ message: "Failed to delete stock inward", error: error.message });
  }
});

// Delete Stock Outward
router.post("/deleteOutward/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch stock outward details before deletion
    const stockResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT ItemDescription, FormattedStockOutwardId, ItemPic FROM stock_outward WHERE id = @id");

    if (stockResult.recordset.length === 0) {
      await saveLog(req, "DELETE_STOCK_OUTWARD", "StockOutward", {
        stockOutwardID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Stock Outward not found" });
    }

    const { ItemDescription, FormattedStockOutwardId, ItemPic } = stockResult.recordset[0];

    // Perform deletion
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM stock_outward WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_STOCK_OUTWARD", "StockOutward", {
        stockOutwardID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Stock Outward not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_STOCK_OUTWARD", "StockOutward", {
      stockOutwardID: req.params.id,
      ItemDescription,
      FormattedStockOutwardId,
      ItemPic,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"] : ["pragya@pragyavani.com", "manoj@pragyavani.com"];

    // Email notification
    const subject = `Stock Outward Deleted: ${ItemDescription} by ${createdByName}`;
    const description = `Stock Outward Deleted: ${ItemDescription}\nDeleted By: ${createdByName || "N/A"}\nStock Outward ID: ${FormattedStockOutwardId}\nImage: ${ItemPic || "None"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
      // Log the email failure
      saveLog(req, "EMAIL_NOTIFICATION_FAILED", "StockOutward", {
        stockOutwardID: req.params.id,
        error: err.message,
      });
    });

    res.status(200).json({ message: "Stock Outward deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_STOCK_OUTWARD_FAILED", "StockOutward", {
      stockOutwardID: req.params.id,
      error: error.message,
    });
    console.error("Delete Stock Outward Error:", error);
    res.status(500).json({ message: "Failed to delete stock outward", error: error.message });
  }
});

module.exports = router;