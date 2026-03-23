const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/service");
const router = express.Router();
const multer = require("multer");
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs"); // Import saveLog
const cors = require("cors"); // Add CORS

// Configure CORS to allow frontend origin
router.use(cors({
  origin: ["http://localhost:3000", "https://your-frontend-domain.com"], // Replace with actual frontend domain
  methods: ["GET", "POST"],
  allowedHeaders: ["Content-Type", "User-Email"],
}));

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0]; // Extracts name before '@' symbol
};

const storage = multer.memoryStorage();
const upload = multer({ storage: storage });

// Validate email format
const isValidEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

// Generate VendorCode (e.g., PSV001)
async function generateVendorCode(pool) {
  const result = await pool
    .request()
    .query("SELECT MAX(id) as maxId FROM vendors");
  const maxId = result.recordset[0].maxId || 0;
  return `PSV${String(maxId + 1).padStart(3, "0")}`;
}

// Health check endpoint
router.get("/health", async (req, res) => {
  try {
    const startTime = Date.now();
    const pool = await poolPromise;
    await pool.request().query("SELECT 1 AS test"); // Test DB connection
    const duration = Date.now() - startTime;
    await saveLog(req, "HEALTH_CHECK", "System", { duration });
    res.status(200).json({
      Success: true,
      Message: "Server and database are healthy",
      Data: { uptime: process.uptime(), duration },
    });
  } catch (error) {
    await saveLog(req, "HEALTH_CHECK_FAILED", "System", { error: error.message });
    console.error("Health Check Error:", error);
    res.status(500).json({
      Success: false,
      Message: "Server or database unhealthy",
      Error: error.message,
    });
  }
});

// Get all vendors or specific vendor by VendorCode
router.get("/GetVendor", async (req, res) => {
  try {
    const { VendorCode } = req.query;
    const pool = await poolPromise;
    let query = `
      SELECT v.*, 
             vd.DocumentId, vd.DocumentName, vd.UploadDate, dt.DocumentTypeName,
             df.FileId, df.FileSize, df.FileExtension
      FROM vendors v
      LEFT JOIN vendor_documents vd ON v.VendorCode = vd.VendorCode
      LEFT JOIN document_types dt ON vd.DocumentTypeId = dt.DocumentTypeId
      LEFT JOIN document_files df ON vd.DocumentId = df.DocumentId
    `;
    if (VendorCode) {
      query += " WHERE v.VendorCode = @VendorCode";
    }

    const result = await pool
      .request()
      .input("VendorCode", sql.NVarChar, VendorCode || null)
      .query(query);

    // Log the fetch action
    await saveLog(req, "FETCH_VENDORS", "Vendor", {
      VendorCode: VendorCode || "All",
      recordCount: result.recordset.length,
    });

    res.status(200).json({
      Success: true,
      Data: result.recordset || [],
      Message: "Vendors fetched successfully",
    });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_VENDORS_FAILED", "Vendor", {
      VendorCode: req.query.VendorCode || "All",
      error: error.message,
    });
    console.error("Get Vendors Error:", error);
    res.status(500).json({
      Success: false,
      Message: "Failed to fetch vendors",
      Error: error.message,
    });
  }
});

// Add new vendor
router.post("/AddVendor", async (req, res) => {
  const startTime = Date.now();
  try {
    const {
      VendorName,
      VendorAddress,
      PinCode,
      PocName,
      PocContact,
      GstNumber,
      ServiceType,
      AccountNo,
      IfscCode,
      AccountHolderName,
      BankName,
      CreatedBy,
      EmailId,
      Password
    } = req.body;

    // Use CreatedBy from request body or header, fallback to 'unknown@pragyavani.com'
    let userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    if (!isValidEmail(userEmail)) {
      console.warn(`Invalid email format for CreatedBy: ${userEmail}, using fallback`);
      userEmail = 'unknown@pragyavani.com';
    }

    if (!VendorName || !VendorAddress || !PinCode) {
      return res.status(400).json({
        Success: false,
        Message: "Vendor Name, Address, and Pin Code are required",
      });
    }

    // Validate and parse PinCode
    const pinCodeInt = parseInt(PinCode, 10);
    if (isNaN(pinCodeInt) || !/^\d{6}$/.test(PinCode)) {
      return res.status(400).json({
        Success: false,
        Message: "Pin Code must be a 6-digit number",
      });
    }

    const pool = await poolPromise;
    // Validate pool connection
    await pool.request().query("SELECT 1 AS test"); // Test DB connection
    console.log(`DB connection validated in ${Date.now() - startTime}ms`);

    const vendorCode = await generateVendorCode(pool);

    const result = await pool
      .request()
      .input("VendorCode", sql.NVarChar, vendorCode)
      .input("VendorName", sql.NVarChar, VendorName)
      .input("VendorAddress", sql.NVarChar, VendorAddress)
      .input("PinCode", sql.Int, pinCodeInt)
      .input("PocName", sql.NVarChar, PocName || null)
      .input("PocContact", sql.NVarChar, PocContact || null)
      .input("GstNumber", sql.NVarChar, GstNumber || null)
      .input("ServiceType", sql.NVarChar, ServiceType || null)
      .input("AccountNo", sql.NVarChar, AccountNo || null)
      .input("IfscCode", sql.NVarChar, IfscCode || null)
      .input("AccountHolderName", sql.NVarChar, AccountHolderName || null)
      .input("BankName", sql.NVarChar, BankName || null)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .input("EmailId", sql.NVarChar, EmailId || null)
      .input("Password", sql.NVarChar, Password || null)
      .query(`
        INSERT INTO vendors (
          VendorCode, VendorName, VendorAddress, PinCode, PocName, PocContact, GstNumber,
          ServiceType, AccountNo, IfscCode, AccountHolderName, BankName, CreatedBy, EmailId, Password
        )
        OUTPUT INSERTED.VendorCode
        VALUES (
          @VendorCode, @VendorName, @VendorAddress, @PinCode, @PocName, @PocContact, @GstNumber,
          @ServiceType, @AccountNo, @IfscCode, @AccountHolderName, @BankName, @CreatedBy, @EmailId, @Password
        )
      `);

    // Log the create action
    await saveLog(req, "CREATE_VENDOR", "Vendor", {
      VendorCode: vendorCode,
      VendorName,
      PocName,
      PocContact,
      EmailId,
      duration: Date.now() - startTime,
    });

    // Defer email notification to prevent response delay
    process.nextTick(() => {
      const subject = `New Vendor Added: ${VendorName}`;
      const description = `New Vendor Added: ${VendorName}\nCreated By: ${getCreatedByName(userEmail) || 'N/A'}`;
      sendEmailNotification(userEmail, null, subject, description, ['pragya@pragyavani.com', 'manoj@pragyavani.com'])
        .catch(emailError => console.error("Email notification error:", emailError.message));
    });

    res.status(201).json({
      Success: true,
      Message: "Vendor added successfully",
      Data: { VendorCode: result.recordset[0].VendorCode, CreatedBy: userEmail, ...req.body },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_VENDOR_FAILED", "Vendor", {
      VendorName: req.body.VendorName,
      PocName: req.body.PocName,
      PocContact: req.body.PocContact,
      EmailId: req.body.EmailId,
      error: error.message,
      duration: Date.now() - startTime,
    });
    console.error("Add Vendor Error:", { message: error.message, stack: error.stack });
    res.status(500).json({
      Success: false,
      Message: "Failed to add vendor",
      Error: error.message,
    });
  }
});

// Update vendor
router.post("/UpdateVendor", upload.array("files"), async (req, res) => {
  try {
    const {
      VendorCode,
      VendorName,
      VendorAddress,
      PinCode,
      PocName,
      PocContact,
      GstNumber,
      ServiceType,
      AccountNo,
      IfscCode,
      AccountHolderName,
      BankName,
      CreatedBy,
      EmailId,
      Password,
      UploadedBy
    } = req.body;

    const files = req.files || [];

    let documentTypeIds = [];
    if (req.body.DocumentTypeIds) {
      documentTypeIds = JSON.parse(req.body.DocumentTypeIds);
    }

    if (files.length !== documentTypeIds.length) {
      return res.status(400).json({
        Success: false,
        Message: "Each file must have a matching DocumentTypeId."
      });
    }

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    // UPDATE VENDOR 
    await transaction.request()
      .input("VendorCode", sql.NVarChar, VendorCode)
      .input("VendorName", sql.NVarChar, VendorName)
      .input("VendorAddress", sql.NVarChar, VendorAddress)
      .input("PinCode", sql.Int, PinCode)
      .input("PocName", sql.NVarChar, PocName)
      .input("PocContact", sql.NVarChar, PocContact)
      .input("GstNumber", sql.NVarChar, GstNumber)
      .input("ServiceType", sql.NVarChar, ServiceType)
      .input("AccountNo", sql.NVarChar, AccountNo)
      .input("IfscCode", sql.NVarChar, IfscCode)
      .input("AccountHolderName", sql.NVarChar, AccountHolderName)
      .input("BankName", sql.NVarChar, BankName)
      .input("CreatedBy", sql.NVarChar, CreatedBy)
      .input("EmailId", sql.NVarChar, EmailId)
      .input("Password", sql.NVarChar, Password)
      .query(`
        UPDATE vendors SET
          VendorName=@VendorName,
          VendorAddress=@VendorAddress,
          PinCode=@PinCode,
          PocName=@PocName,
          PocContact=@PocContact,
          GstNumber=@GstNumber,
          ServiceType=@ServiceType,
          AccountNo=@AccountNo,
          IfscCode=@IfscCode,
          AccountHolderName=@AccountHolderName,
          BankName=@BankName,
          CreatedBy=@CreatedBy,
          EmailId=@EmailId,
          Password=@Password
        WHERE VendorCode=@VendorCode
      `);

    // UPLOAD FILES 
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const docTypeId = documentTypeIds[i];

      const insDoc = await transaction.request()
        .input("VendorCode", sql.NVarChar, VendorCode)
        .input("DocumentTypeId", sql.Int, docTypeId)
        .input("DocumentName", sql.NVarChar, file.originalname)
        .input("UploadedBy", sql.NVarChar, UploadedBy)
        .query(`
          INSERT INTO vendor_documents(VendorCode, DocumentTypeId, DocumentName, UploadedBy)
          OUTPUT INSERTED.DocumentId
          VALUES(@VendorCode, @DocumentTypeId, @DocumentName, @UploadedBy)
        `);

      const documentId = insDoc.recordset[0].DocumentId;

      await transaction.request()
        .input("DocumentId", sql.Int, documentId)
        .input("FileContent", sql.VarBinary(sql.MAX), file.buffer)
        .input("FileSize", sql.BigInt, file.size)
        .input("FileExtension", sql.NVarChar, file.originalname.split('.').pop())
        .query(`
          INSERT INTO document_files (DocumentId, FileContent, FileSize, FileExtension)
          VALUES (@DocumentId, @FileContent, @FileSize, @FileExtension)
        `);
    }

    await transaction.commit();

    res.json({
      Success: true,
      Message: "Vendor updated successfully"
    });

  } catch (error) {
    console.log("UPDATE VENDOR ERROR:", error);
    res.status(500).json({
      Success: false,
      Message: "Update failed",
      Error: error.message
    });
  }
});


// Delete vendor
router.post("/DeleteVendor", async (req, res) => {
  try {
    const { VendorCode } = req.body;
    if (!VendorCode) {
      return res.status(400).json({
        Success: false,
        Message: "VendorCode is required",
      });
    }

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    try {
      await transaction.begin();

      await transaction.request()
        .input("VendorCode", sql.NVarChar, VendorCode)
        .query(`
          DELETE df 
          FROM document_files df
          INNER JOIN vendor_documents vd ON df.DocumentId = vd.DocumentId
          WHERE vd.VendorCode = @VendorCode
        `);

      await transaction.request()
        .input("VendorCode", sql.NVarChar, VendorCode)
        .query("DELETE FROM vendor_documents WHERE VendorCode = @VendorCode");

      const result = await transaction.request()
        .input("VendorCode", sql.NVarChar, VendorCode)
        .query("DELETE FROM vendors WHERE VendorCode = @VendorCode");

      if (result.rowsAffected[0] === 0) {
        await saveLog(req, "DELETE_VENDOR", "Vendor", {
          VendorCode,
          found: false,
        });
        throw new Error("Vendor not found");
      }

      // Log the delete action
      await saveLog(req, "DELETE_VENDOR", "Vendor", {
        VendorCode,
        found: true,
      });

      await transaction.commit();
      res.status(200).json({
        Success: true,
        Message: "Vendor and associated documents deleted successfully",
      });
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_VENDOR_FAILED", "Vendor", {
      VendorCode: req.body.VendorCode,
      error: error.message,
    });
    console.error("Delete Vendor Error:", error);
    res.status(500).json({
      Success: false,
      Message: "Failed to delete vendor",
      Error: error.message,
    });
  }
});

// Upload vendor document
router.post("/UploadDocument", upload.single("file"), async (req, res) => {
  try {
    const { VendorCode, DocumentTypeId, UploadedBy } = req.body;
    const file = req.file;

    if (!VendorCode || !DocumentTypeId || !file) {
      return res.status(400).json({
        Success: false,
        Message: "VendorCode, DocumentTypeId, and file are required",
      });
    }

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);
    try {
      await transaction.begin();

      const documentResult = await transaction.request()
        .input("VendorCode", sql.NVarChar, VendorCode)
        .input("DocumentTypeId", sql.Int, DocumentTypeId)
        .input("DocumentName", sql.NVarChar, file.originalname)
        .input("UploadedBy", sql.NVarChar, UploadedBy || null)
        .query(`
          INSERT INTO vendor_documents (VendorCode, DocumentTypeId, DocumentName, UploadedBy)
          OUTPUT INSERTED.DocumentId
          VALUES (@VendorCode, @DocumentTypeId, @DocumentName, @UploadedBy)
        `);

      const documentId = documentResult.recordset[0].DocumentId;

      await transaction.request()
        .input("DocumentId", sql.Int, documentId)
        .input("FileContent", sql.VarBinary(sql.MAX), file.buffer)
        .input("FileSize", sql.BigInt, file.size)
        .input("FileExtension", sql.NVarChar, file.originalname.split('.').pop())
        .query(`
          INSERT INTO document_files (DocumentId, FileContent, FileSize, FileExtension)
          VALUES (@DocumentId, @FileContent, @FileSize, @FileExtension)
        `);

      // Log the upload action
      await saveLog(req, "UPLOAD_DOCUMENT", "Vendor", {
        VendorCode,
        DocumentTypeId,
        DocumentId: documentId,
        DocumentName: file.originalname,
      });

      await transaction.commit();
      res.status(201).json({
        Success: true,
        Message: "Document uploaded successfully",
        Data: { DocumentId: documentId },
      });
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  } catch (error) {
    // Log the failed upload action
    await saveLog(req, "UPLOAD_DOCUMENT_FAILED", "Vendor", {
      VendorCode: req.body.VendorCode,
      DocumentTypeId: req.body.DocumentTypeId,
      error: error.message,
    });
    console.error("Upload Document Error:", error);
    res.status(500).json({
      Success: false,
      Message: "Failed to upload document",
      Error: error.message,
    });
  }
});

// Get document types
router.get("/GetDocumentTypes", async (req, res) => {
  const startTime = Date.now();
  try {
    const pool = await poolPromise;
    // Validate pool connection
    await pool.request().query("SELECT 1 AS test"); // Test DB connection
    console.log(`DB connection validated in ${Date.now() - startTime}ms`);

    const result = await pool.request().query("SELECT * FROM document_types");

    // Log the fetch action
    await saveLog(req, "FETCH_DOCUMENT_TYPES", "Vendor", {
      recordCount: result.recordset.length,
      duration: Date.now() - startTime,
    });

    res.status(200).json({
      Success: true,
      Data: result.recordset || [],
      Message: "Document types fetched successfully",
    });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_DOCUMENT_TYPES_FAILED", "Vendor", {
      error: error.message,
      duration: Date.now() - startTime,
    });
    console.error("Get Document Types Error:", { message: error.message, stack: error.stack });
    res.status(500).json({
      Success: false,
      Message: "Failed to fetch document types",
      Error: error.message,
    });
  }
});

module.exports = router;