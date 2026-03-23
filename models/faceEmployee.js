const sql = require('mssql');
require('dotenv').config();

const config = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || 'BIO',
  server: process.env.DB_SERVER || 'localhost\\SQLEXPRESS',
  database: process.env.DB_NAME || 'pragyavani',
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
  options: { encrypt: false, trustServerCertificate: true }
};

const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then(pool => {
    console.log('✅ Connected to MSSQL Database for Face Employee');
    return pool;
  })
  .catch(err => {
    console.error('❌ Database Connection Failed for Face Employee: ', err);
    throw err;
  });

async function initializeTables() {
  const createFaceEmployeeTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'faceEmp')
    BEGIN
      CREATE TABLE faceEmp (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        Name NVARCHAR(255) NOT NULL,
        EmpId NVARCHAR(50) NOT NULL UNIQUE,
        Email NVARCHAR(255) NOT NULL,
        FaceDescriptor NVARCHAR(MAX) NOT NULL,
        RegistrationImage NVARCHAR(MAX) NULL
      )
    END
  `;
  try {
    const pool = await poolPromise;
    await pool.request().query(createFaceEmployeeTableQuery);
    console.log('✅ faceEmp table initialized');
  } catch (error) {
    console.error('❌ Error initializing faceEmp table:', error);
  }
}

initializeTables();

async function registerEmployee(name, empId, email, faceDescriptor, registrationImage = null) {
  const pool = await poolPromise;
  // Validate inputs
  if (!name || typeof name !== 'string' || name.trim() === '') {
    throw new Error('Invalid name: must be a non-empty string');
  }
  if (!empId || typeof empId !== 'string' || empId.trim() === '') {
    throw new Error('Invalid EmpId: must be a non-empty string');
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Invalid email format');
  }
  if (!Array.isArray(faceDescriptor) || faceDescriptor.length === 0) {
    throw new Error('Invalid faceDescriptor: must be a non-empty array');
  }
  if (registrationImage && typeof registrationImage !== 'string') {
    throw new Error('Invalid registrationImage: must be a base64 string or null');
  }

  // Check for existing EmpId
  const checkQuery = 'SELECT COUNT(*) AS count, Id FROM faceEmp WHERE EmpId = @EmpId GROUP BY Id';
  const checkResult = await pool.request()
    .input('EmpId', sql.NVarChar, empId)
    .query(checkQuery);
  
  const faceDescriptorJson = JSON.stringify(faceDescriptor);
  const registrationImageValue = registrationImage ? registrationImage : null;

  if (checkResult.recordset.length > 0) {
    // Update existing employee (update all provided fields)
    const existingId = checkResult.recordset[0].Id;
    const updateQuery = `
      UPDATE faceEmp 
      SET Name = @Name, Email = @Email, FaceDescriptor = @FaceDescriptor${
        registrationImage ? ', RegistrationImage = @RegistrationImage' : ''
      } 
      WHERE Id = @Id
    `;
    const updateRequest = pool.request()
      .input('Name', sql.NVarChar, name)
      .input('Email', sql.NVarChar, email)
      .input('FaceDescriptor', sql.NVarChar, faceDescriptorJson)
      .input('Id', sql.Int, existingId);
    if (registrationImage) {
      updateRequest.input('RegistrationImage', sql.NVarChar, registrationImageValue);
    }
    await updateRequest.query(updateQuery);
    return { id: existingId, updated: true };
  } else {
    // Insert new employee
    const insertQuery = `
      INSERT INTO faceEmp (Name, EmpId, Email, FaceDescriptor${registrationImage ? ', RegistrationImage' : ''}) 
      VALUES (@Name, @EmpId, @Email, @FaceDescriptor${registrationImage ? ', @RegistrationImage' : ''});
      SELECT SCOPE_IDENTITY() AS Id
    `;
    const insertRequest = pool.request()
      .input('Name', sql.NVarChar, name)
      .input('EmpId', sql.NVarChar, empId)
      .input('Email', sql.NVarChar, email)
      .input('FaceDescriptor', sql.NVarChar, faceDescriptorJson);
    if (registrationImage) {
      insertRequest.input('RegistrationImage', sql.NVarChar, registrationImageValue);
    }
    const result = await insertRequest.query(insertQuery);
    return { id: result.recordset[0].Id, updated: false };
  }
}

async function getAllFaceDescriptors() {
  const pool = await poolPromise;
  const result = await pool.request().query('SELECT Id, EmpId, Email, Name, FaceDescriptor, RegistrationImage FROM faceEmp');
  return result.recordset.map(row => ({
    id: row.Id,
    empId: row.EmpId,
    email: row.Email,
    name: row.Name,
    faceDescriptor: new Float32Array(JSON.parse(row.FaceDescriptor)),
    registrationImage: row.RegistrationImage // base64 or null
  }));
}

async function verifyFace(imageBase64) {
  if (!imageBase64) {
    throw new Error('imageBase64 is required for verification');
  }
  // Note: Full image processing requires sharp/vision libs; here we assume frontend sends descriptor.
  // For backend verification, you'd need to extract descriptor from imageBase64 (e.g., using node-canvas + tfjs-node).
  // Placeholder: Return null if no descriptor provided; in practice, integrate tfjs-node for extraction.
  throw new Error('Backend verification requires face descriptor extraction; use frontend for free SDK');
}

// Cosine similarity for two vectors
function cosineSimilarity(vecA, vecB) {
  const dotProduct = vecA.reduce((sum, a, i) => sum + a * vecB[i], 0);
  const magA = Math.sqrt(vecA.reduce((sum, a) => sum + a * a, 0));
  const magB = Math.sqrt(vecB.reduce((sum, b) => sum + b * b, 0));
  return dotProduct / (magA * magB);
}

async function matchFaceDescriptor(inputDescriptor) {
  if (!Array.isArray(inputDescriptor) || inputDescriptor.length !== 128) {
    throw new Error('Invalid inputDescriptor: must be 128-dim array');
  }
  const pool = await poolPromise;
  const result = await pool.request().query('SELECT Id, EmpId, Email, Name, FaceDescriptor FROM faceEmp');
  let bestMatch = null;
  let bestSimilarity = -1;
  const threshold = 0.6; // Adjust based on testing
  result.recordset.forEach(row => {
    const storedDescriptor = new Float32Array(JSON.parse(row.FaceDescriptor));
    const similarity = cosineSimilarity(inputDescriptor, Array.from(storedDescriptor));
    if (similarity > bestSimilarity && similarity > threshold) {
      bestSimilarity = similarity;
      bestMatch = {
        id: row.Id,
        empId: row.EmpId,
        email: row.Email,
        name: row.Name,
        confidence: similarity
      };
    }
  });
  return bestMatch ? { isMatch: true, ...bestMatch } : { isMatch: false };
}

module.exports = { registerEmployee, getAllFaceDescriptors, matchFaceDescriptor, poolPromise };