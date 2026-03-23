const sql = require("mssql");
require("dotenv").config();

const config = {
  user: process.env.DB_USER || "sa",
  password: process.env.DB_PASSWORD || "BIO",
  server: process.env.DB_SERVER || "localhost\\SQLEXPRESS",
  database: process.env.DB_NAME || "pragyavani",
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000,
  },
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
};

const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then((pool) => {
    console.log("✅ Connected to MSSQL Database");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed: ", err);
    throw err;
  });

async function initializeTables() {
  try {
    const pool = await poolPromise;

    const checkTablesQuery = `
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'vendors')
      BEGIN
        -- Vendors Table
        CREATE TABLE vendors (
          id INT IDENTITY(1,1) PRIMARY KEY,
          VendorCode NVARCHAR(10) NOT NULL,
          VendorName NVARCHAR(255) NOT NULL,
          VendorAddress NVARCHAR(255) NOT NULL,
          PinCode INT NOT NULL,
          PocName NVARCHAR(255) NULL,
          PocContact NVARCHAR(50) NULL,
          GstNumber NVARCHAR(15) NULL,
          ServiceType NVARCHAR(100) NULL,
          AccountNo NVARCHAR(50) NULL,
          IfscCode NVARCHAR(11) NULL,
          AccountHolderName NVARCHAR(255) NULL,
          BankName NVARCHAR(255) NULL,
		  Email NVARCHAR(255) NULL,
		  Password NVARCHAR(255) NULL,
          CreatedBy NVARCHAR(100) NULL,
          CreatedDate DATETIME DEFAULT GETDATE(),
          CONSTRAINT UQ_VendorCode UNIQUE (VendorCode)
        );
        PRINT 'Vendors table created';
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'document_types')
      BEGIN
        -- Document Types Table
        CREATE TABLE document_types (
          DocumentTypeId INT IDENTITY(1,1) PRIMARY KEY,
          DocumentTypeName NVARCHAR(100) NOT NULL
        );
        INSERT INTO document_types (DocumentTypeName) VALUES 
          ('GST Certificate'),
          ('Bank Details'),
          ('ID Proof'),
          ('Other');
        PRINT 'Document Types table created and initialized';
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'vendor_documents')
      BEGIN
        -- Vendor Documents Table
        CREATE TABLE vendor_documents (
          DocumentId INT IDENTITY(1,1) PRIMARY KEY,
          VendorCode NVARCHAR(10) NOT NULL,
          DocumentTypeId INT NOT NULL,
          DocumentName NVARCHAR(255) NOT NULL,
          UploadedBy NVARCHAR(100) NULL,
          UploadDate DATETIME DEFAULT GETDATE(),
          FOREIGN KEY (VendorCode) REFERENCES vendors(VendorCode),
          FOREIGN KEY (DocumentTypeId) REFERENCES document_types(DocumentTypeId)
        );
        PRINT 'Vendor Documents table created';
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'document_files')
      BEGIN
        -- Document Files Table
        CREATE TABLE document_files (
          FileId INT IDENTITY(1,1) PRIMARY KEY,
          DocumentId INT NOT NULL,
          FileContent VARBINARY(MAX) NOT NULL,
          FileSize BIGINT NOT NULL,
          FileExtension NVARCHAR(10) NOT NULL,
          FOREIGN KEY (DocumentId) REFERENCES vendor_documents(DocumentId)
        );
        PRINT 'Document Files table created';
      END
    `;

    await pool.request().query(checkTablesQuery);
    console.log("✅ Database tables checked and initialized if necessary");
  } catch (error) {
    console.error("❌ Error initializing tables:", error);
    throw error;
  }
}

initializeTables();

module.exports = poolPromise;