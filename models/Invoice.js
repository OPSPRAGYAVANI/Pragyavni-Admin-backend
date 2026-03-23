const sql = require('mssql');
require('dotenv').config();

const config = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || 'BIO',
  server: process.env.DB_SERVER || 'localhost\\SQLEXPRESS',
  database: process.env.DB_NAME || 'pragyavani',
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
    console.log('Connected to MSSQL for Invoices');
    return pool;
  })
  .catch((err) => {
    console.error('Database Connection Failed: ', err);
    throw err;
  });

async function initializeTable() {
  const createInvoiceTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'invoices')
    BEGIN
      CREATE TABLE invoices (
        id INT IDENTITY(1,1) PRIMARY KEY,
        invoiceNo NVARCHAR(255) NOT NULL,
        invoiceDate NVARCHAR(255) NOT NULL,
        dueDate NVARCHAR(255) NOT NULL,
        customer NVARCHAR(255) NOT NULL,
        shippingAddress NVARCHAR(MAX) NOT NULL,
        email NVARCHAR(255),
        contact NVARCHAR(255),
        orderNo NVARCHAR(255) NOT NULL,
        projectId NVARCHAR(MAX) NOT NULL,
        boqNo NVARCHAR(255) NOT NULL,
        materialDetails NVARCHAR(MAX),
        invoiceFormat NVARCHAR(50) NOT NULL,
        terms NVARCHAR(MAX),
        items NVARCHAR(MAX) NOT NULL,
        CreatedBy NVARCHAR(255) NOT NULL,
        GST NVARCHAR(50),
        GSTNo NVARCHAR(50),
        placeOfSupply NVARCHAR(255) NOT NULL, -- Added placeOfSupply
        status NVARCHAR(55) DEFAULT 'Draft'
      )
    END
    ELSE
    BEGIN
      -- Add missing status column
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('invoices') AND name = 'status')
      BEGIN
        ALTER TABLE invoices ADD status NVARCHAR(55) DEFAULT 'Draft'
      END

      -- Add missing dueDate column
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('invoices') AND name = 'dueDate')
      BEGIN
        ALTER TABLE invoices ADD dueDate NVARCHAR(255) NOT NULL DEFAULT ''
      END

      -- Add missing placeOfSupply column
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('invoices') AND name = 'placeOfSupply')
      BEGIN
        ALTER TABLE invoices ADD placeOfSupply NVARCHAR(255) NOT NULL DEFAULT ''
      END
    END
  `;

  const createPaymentTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'payments')
    BEGIN
      CREATE TABLE payments (
        id INT IDENTITY(1,1) PRIMARY KEY,
        invoiceId INT NOT NULL,
        paymentDate NVARCHAR(255) NOT NULL,
        utrReference NVARCHAR(255) NOT NULL,
        amount DECIMAL(18,2) NOT NULL,
        paymentMode NVARCHAR(50) NOT NULL,
        CreatedBy NVARCHAR(255) NOT NULL,
        CreatedAt DATETIME DEFAULT GETDATE()
        -- FOREIGN KEY REMOVED (as per your request)
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createInvoiceTableQuery);
    await pool.request().query(createPaymentTableQuery);
    console.log('Invoices and Payments tables initialized');
  } catch (error) {
    console.error('Error initializing tables:', error);
    throw error;
  }
}

initializeTable();

module.exports = poolPromise;