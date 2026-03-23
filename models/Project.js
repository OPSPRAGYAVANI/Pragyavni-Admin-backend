const sql = require("mssql");
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const config = {
  user: process.env.DB_USER || "sa",
  password: process.env.DB_PASSWORD || "BIO",
  server: process.env.DB_SERVER || "localhost\\SQLEXPRESS",
  database: process.env.DB_NAME || "pragyavani",
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000
  },
  options: {
    encrypt: false,
    trustServerCertificate: true
  }
};

const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then(pool => {
    console.log('Connected to MSSQL');
    return pool;
  })
  .catch(err => console.log('Database Connection Failed: ', err));

async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'projects')
    BEGIN
      CREATE TABLE projects (
        id INT IDENTITY(1,1) PRIMARY KEY,
        projectID NVARCHAR(255) UNIQUE NOT NULL,
        clientId NVARCHAR(255),
        quotationNo NVARCHAR(255),
        executorName NVARCHAR(255),
        status NVARCHAR(255),
        workDetails NVARCHAR(MAX),
        workAddress NVARCHAR(MAX),
        vendorCode NVARCHAR(255),
        vendorName NVARCHAR(255),
        contactNo NVARCHAR(255),
        budget NVARCHAR(255),
        budgetStatus NVARCHAR(255),
        createdBy NVARCHAR(255),
        startDate DATE,
        endDate DATE,
        pincode NVARCHAR(6),
        sitepoc NVARCHAR(255),
        sitepocnumber NVARCHAR(255),
        invoiceNo NVARCHAR(50) NULL,
        invoiceDate DATE NULL,
        invoiceAmount DECIMAL(18,2) NULL,
        poNumber NVARCHAR(255) NULL,
        supportingDocuments NVARCHAR(MAX) NULL
      )
     END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'projects' AND COLUMN_NAME = 'projectID')
      BEGIN
        ALTER TABLE projects ADD projectID NVARCHAR(255) UNIQUE NOT NULL DEFAULT 'PID0567';
        UPDATE projects
        SET projectID = 'PID' + RIGHT('0000' + CAST(ROW_NUMBER() OVER (ORDER BY id) + 556 AS NVARCHAR), 4)
        WHERE projectID IS NULL OR projectID NOT LIKE 'PID%';
      END
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'projects' AND COLUMN_NAME = 'poNumber')
      BEGIN
        ALTER TABLE projects ADD poNumber NVARCHAR(255) NULL;
      END
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'projects' AND COLUMN_NAME = 'supportingDocuments')
      BEGIN
        ALTER TABLE projects ADD supportingDocuments NVARCHAR(MAX) NULL;
      END
    END
  `;
  
  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("Projects table initialized");
  } catch (error) {
    console.error("Error initializing table:", error);
  }
}

initializeTable();

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, '..', 'uploads', 'project-documents');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit per file
  },
  fileFilter: (req, file, cb) => {
    // Accept images and PDFs only
    if (file.mimetype === 'image/jpeg' || 
        file.mimetype === 'image/png' || 
        file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only JPEG, PNG, and PDF files are allowed'), false);
    }
  }
});

module.exports = { poolPromise, upload };