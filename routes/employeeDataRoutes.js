// routes/employeeDataRoutes.js
const express = require('express');
const sql = require('mssql');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const poolPromise = require('../models/employeeData.js');
const { sendEmailNotification } = require('../email/emailService');
const { saveLog } = require('../utils/logs');
const router = express.Router();

/* -------------------------------------------------------------
   Upload folder  (unchanged)
------------------------------------------------------------- */
const UPLOAD_ROOT = path.join(__dirname, '..', 'Uploads', 'employeeData');
if (!fs.existsSync(UPLOAD_ROOT)) {
  fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
}

/* -------------------------------------------------------------
   Multer config – **force asset images into the same folder**
------------------------------------------------------------- */
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_ROOT);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|pdf/;
    const ok = allowed.test(path.extname(file.originalname).toLowerCase()) &&
               allowed.test(file.mimetype);
    ok ? cb(null, true) : cb(new Error('Only jpeg, jpg, png, pdf allowed'));
  }
});

/* -------------------------------------------------------------
   Dynamic multer fields (static + up to 10 asset image fields)
------------------------------------------------------------- */
function multerFieldsSafe(baseFields) {
  const fields = [...baseFields];
  for (let i = 0; i < 10; i++) fields.push({ name: `asset_${i}_image`, maxCount: 10 });
  return (req, res, next) => {
    const fn = upload.fields(fields);
    fn(req, res, err => {
      if (err) {
        console.error('Multer error:', err);
        return res.status(400).json({ Success: false, Message: err.message });
      }
      next();
    });
  };
}

/* -------------------------------------------------------------
   Helper utilities – unchanged
------------------------------------------------------------- */
const toRelativePath = abs => abs ? `/${path.relative(path.join(__dirname, '..'), abs).replace(/\\/g, '/')}` : null;

const getFileOrUrl = (field, req) => req.files?.[field] ? toRelativePath(req.files[field][0].path) : (req.body[field] || null);

const getUserEmail = req => {
  return req.body?.createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
};

const getCreatedByName = email => (email && email.includes('@')) ? email.split('@')[0] : 'N/A';

/* -------------------------------------------------------------
   Assets parser – unchanged
------------------------------------------------------------- */
const parseAssets = (raw, req) => {
  if (!raw) return null;

  let arr;
  try {
    if (Array.isArray(raw)) arr = raw;
    else if (typeof raw === 'string') {
      if (raw.trim().startsWith('[object')) throw new Error('Assets must be a JSON array, not an object literal');
      arr = JSON.parse(raw);
    } else throw new Error('Assets must be a JSON string or an array');
  } catch (e) {
    throw new Error('Invalid assets format – must be a JSON array');
  }

  if (!Array.isArray(arr)) throw new Error('Assets must be an array');

  for (let i = 0; i < arr.length; i++) {
    const key = `asset_${i}_image`;
    if (req.files?.[key]) {
      arr[i].images = req.files[key].map(f => toRelativePath(f.path));
    } else if (!Array.isArray(arr[i].images)) {
      arr[i].images = [];
    }
  }
  return JSON.stringify(arr);
};

/* -------------------------------------------------------------
   Routes
------------------------------------------------------------- */

/* ---------- ADD EMPLOYEE ---------- */
router.post(
  '/addEmployee',
  multerFieldsSafe([
    { name: 'profilePhoto', maxCount: 1 },
    { name: 'bankAccountDocument', maxCount: 1 },
    { name: 'panFront', maxCount: 1 }, { name: 'panBack', maxCount: 1 },
    { name: 'aadhaarFront', maxCount: 1 }, { name: 'aadhaarBack', maxCount: 1 },
    { name: 'offerLetter', maxCount: 1 },
    { name: 'mastersDocument', maxCount: 1 }, { name: 'bachelorsDocument', maxCount: 1 },
    { name: 'intermediateDocument', maxCount: 1 }, { name: 'highSchoolDocument', maxCount: 1 }
  ]),
  async (req, res) => {
    const userEmail = getUserEmail(req);
    const createdByName = getCreatedByName(userEmail);
    let assetsJson = null;

    try {
      const {
        fullName, employeeId, createdBy, contactNumber, alternateContact,
        assets,
        // Family fields
        familyName1, familyRelation1, familyContact1, familyAddress1,
        familyName2, familyRelation2, familyContact2, familyAddress2,
        familyName3, familyRelation3, familyContact3, familyAddress3,
        familyName4, familyRelation4, familyContact4, familyAddress4,
        ...rest
      } = req.body;

      if (!fullName || !employeeId || !createdBy) {
        return res.status(400).json({ message: 'fullName, employeeId and createdBy are required' });
      }
      if (contactNumber && !/^[6-9]\d{9}$/.test(contactNumber)) {
        return res.status(400).json({ message: 'contactNumber must be 10 digits (6-9 start)' });
      }
      if (alternateContact && !/^[6-9]\d{9}$/.test(alternateContact)) {
        return res.status(400).json({ message: 'alternateContact must be 10 digits (6-9 start)' });
      }

      assetsJson = parseAssets(assets, req);

      const fileFields = [
        'profilePhoto', 'bankAccountDocument', 'panFront', 'panBack',
        'aadhaarFront', 'aadhaarBack', 'offerLetter',
        'mastersDocument', 'bachelorsDocument', 'intermediateDocument', 'highSchoolDocument'
      ];
      const fileMap = {};
      fileFields.forEach(f => fileMap[f] = getFileOrUrl(f, req));

      const pool = await poolPromise;
      const insertResult = await pool.request()
        .input('fullName', sql.NVarChar, fullName)
        .input('employeeId', sql.NVarChar, employeeId)
        .input('createdBy', sql.NVarChar, userEmail)
        .input('isActive', sql.Bit, 1)
        .input('assets', sql.NVarChar, assetsJson)
        .input('gender', sql.NVarChar, rest.gender || null)
        .input('dateOfBirth', sql.NVarChar, rest.dateOfBirth || null)
        .input('contactNumber', sql.NVarChar, contactNumber || null)
        .input('alternateContact', sql.NVarChar, alternateContact || null)
        .input('email', sql.NVarChar, rest.email || null)
        .input('profilePhoto', sql.NVarChar, fileMap.profilePhoto)
        .input('address', sql.NVarChar, rest.address || null)
        .input('city', sql.NVarChar, rest.city || null)
        .input('state', sql.NVarChar, rest.state || null)
        .input('pincode', sql.NVarChar, rest.pincode || null)
        .input('designation', sql.NVarChar, rest.designation || null)
        .input('department', sql.NVarChar, rest.department || null)
        .input('joiningDate', sql.NVarChar, rest.joiningDate || null)
        .input('employmentType', sql.NVarChar, rest.employmentType || null)
        .input('employeeStatus', sql.NVarChar, rest.employeeStatus || null)
        .input('reportingManager', sql.NVarChar, rest.reportingManager || null)
        .input('workLocation', sql.NVarChar, rest.workLocation || null)
        .input('accessLevel', sql.NVarChar, rest.accessLevel || null)
        .input('bankName', sql.NVarChar, rest.bankName || null)
        .input('bankAccountNumber', sql.NVarChar, rest.bankAccountNumber || null)
        .input('bankAccountDocument', sql.NVarChar, fileMap.bankAccountDocument)
        .input('ifscCode', sql.NVarChar, rest.ifscCode || null)
        .input('panNumber', sql.NVarChar, rest.panNumber || null)
        .input('panFront', sql.NVarChar, fileMap.panFront)
        .input('panBack', sql.NVarChar, fileMap.panBack)
        .input('aadhaarNumber', sql.NVarChar, rest.aadhaarNumber || null)
        .input('aadhaarFront', sql.NVarChar, fileMap.aadhaarFront)
        .input('aadhaarBack', sql.NVarChar, fileMap.aadhaarBack)
        .input('offerLetter', sql.NVarChar, fileMap.offerLetter)
        .input('mastersDegree', sql.NVarChar, rest.mastersDegree || null)
        .input('mastersRollNo', sql.NVarChar, rest.mastersRollNo || null)
        .input('mastersPercentage', sql.NVarChar, rest.mastersPercentage || null)
        .input('mastersYear', sql.NVarChar, rest.mastersYear || null)
        .input('mastersDocument', sql.NVarChar, fileMap.mastersDocument)
        .input('bachelorsDegree', sql.NVarChar, rest.bachelorsDegree || null)
        .input('bachelorsRollNo', sql.NVarChar, rest.bachelorsRollNo || null)
        .input('bachelorsPercentage', sql.NVarChar, rest.bachelorsPercentage || null)
        .input('bachelorsYear', sql.NVarChar, rest.bachelorsYear || null)
        .input('bachelorsDocument', sql.NVarChar, fileMap.bachelorsDocument)
        .input('intermediateBoard', sql.NVarChar, rest.intermediateBoard || null)
        .input('intermediateRollNo', sql.NVarChar, rest.intermediateRollNo || null)
        .input('intermediatePercentage', sql.NVarChar, rest.intermediatePercentage || null)
        .input('intermediateYear', sql.NVarChar, rest.intermediateYear || null)
        .input('intermediateDocument', sql.NVarChar, fileMap.intermediateDocument)
        .input('highSchoolBoard', sql.NVarChar, rest.highSchoolBoard || null)
        .input('highSchoolRollNo', sql.NVarChar, rest.highSchoolRollNo || null)
        .input('highSchoolPercentage', sql.NVarChar, rest.highSchoolPercentage || null)
        .input('highSchoolYear', sql.NVarChar, rest.highSchoolYear || null)
        .input('highSchoolDocument', sql.NVarChar, fileMap.highSchoolDocument)
        // === FAMILY FIELDS ===
        .input('familyName1', sql.NVarChar, familyName1 || null)
        .input('familyRelation1', sql.NVarChar, familyRelation1 || null)
        .input('familyContact1', sql.NVarChar, familyContact1 || null)
        .input('familyAddress1', sql.NVarChar, familyAddress1 || null)
        .input('familyName2', sql.NVarChar, familyName2 || null)
        .input('familyRelation2', sql.NVarChar, familyRelation2 || null)
        .input('familyContact2', sql.NVarChar, familyContact2 || null)
        .input('familyAddress2', sql.NVarChar, familyAddress2 || null)
        .input('familyName3', sql.NVarChar, familyName3 || null)
        .input('familyRelation3', sql.NVarChar, familyRelation3 || null)
        .input('familyContact3', sql.NVarChar, familyContact3 || null)
        .input('familyAddress3', sql.NVarChar, familyAddress3 || null)
        .input('familyName4', sql.NVarChar, familyName4 || null)
        .input('familyRelation4', sql.NVarChar, familyRelation4 || null)
        .input('familyContact4', sql.NVarChar, familyContact4 || null)
        .input('familyAddress4', sql.NVarChar, familyAddress4 || null)
        .query(`
          INSERT INTO employeeData (
            fullName, gender, dateOfBirth, contactNumber, alternateContact, email, profilePhoto,
            address, city, state, pincode, employeeId, designation, department, joiningDate,
            employmentType, employeeStatus, reportingManager, workLocation, accessLevel,
            bankName, bankAccountNumber, bankAccountDocument, ifscCode, panNumber,
            panFront, panBack, aadhaarNumber, aadhaarFront, aadhaarBack, offerLetter,
            mastersDegree, mastersRollNo, mastersPercentage, mastersYear, mastersDocument,
            bachelorsDegree, bachelorsRollNo, bachelorsPercentage, bachelorsYear, bachelorsDocument,
            intermediateBoard, intermediateRollNo, intermediatePercentage, intermediateYear, intermediateDocument,
            highSchoolBoard, highSchoolRollNo, highSchoolPercentage, highSchoolYear, highSchoolDocument,
            assets, createdBy, isActive,
            familyName1, familyRelation1, familyContact1, familyAddress1,
            familyName2, familyRelation2, familyContact2, familyAddress2,
            familyName3, familyRelation3, familyContact3, familyAddress3,
            familyName4, familyRelation4, familyContact4, familyAddress4
          )
          OUTPUT INSERTED.id
          VALUES (
            @fullName, @gender, @dateOfBirth, @contactNumber, @alternateContact, @email, @profilePhoto,
            @address, @city, @state, @pincode, @employeeId, @designation, @department, @joiningDate,
            @employmentType, @employeeStatus, @reportingManager, @workLocation, @accessLevel,
            @bankName, @bankAccountNumber, @bankAccountDocument, @ifscCode, @panNumber,
            @panFront, @panBack, @aadhaarNumber, @aadhaarFront, @aadhaarBack, @offerLetter,
            @mastersDegree, @mastersRollNo, @mastersPercentage, @mastersYear, @mastersDocument,
            @bachelorsDegree, @bachelorsRollNo, @bachelorsPercentage, @bachelorsYear, @bachelorsDocument,
            @intermediateBoard, @intermediateRollNo, @intermediatePercentage, @intermediateYear, @intermediateDocument,
            @highSchoolBoard, @highSchoolRollNo, @highSchoolPercentage, @highSchoolYear, @highSchoolDocument,
            @assets, @createdBy, @isActive,
            @familyName1, @familyRelation1, @familyContact1, @familyAddress1,
            @familyName2, @familyRelation2, @familyContact2, @familyAddress2,
            @familyName3, @familyRelation3, @familyContact3, @familyAddress3,
            @familyName4, @familyRelation4, @familyContact4, @familyAddress4
          );
        `);

      const newId = insertResult.recordset[0].id;

      await saveLog(req, "CREATE_EMPLOYEE", "Employee", { employeeId: newId, fullName, employeeId });

      const managerEmail = rest.reportingManager ? (await pool.request()
        .input('name', sql.NVarChar, rest.reportingManager)
        .query(`SELECT email FROM employeeData WHERE fullName = @name AND isActive = 1`)
        .then(r => r.recordset[0]?.email)) : null;

      await sendEmailNotification(
        managerEmail || userEmail,
        managerEmail ? [userEmail] : [],
        `New Employee Added: ${fullName} by ${createdByName}`,
        `Name: ${fullName}\nCreated By: ${createdByName}\nEmployee DB ID: ${newId}`
      );

      res.status(201).json({
        message: 'Employee added successfully!',
        data: { id: newId, assets: assetsJson ? JSON.parse(assetsJson) : null, ...req.body, ...fileMap }
      });
    } catch (err) {
      await saveLog(req, "CREATE_EMPLOYEE_FAILED", "Employee", {
        fullName: req.body.fullName,
        employeeId: req.body.employeeId,
        error: err.message
      });
      console.error('addEmployee error:', err);
      res.status(500).json({ message: 'Failed to add employee', error: err.message });
    }
  }
);

/* ---------- UPDATE EMPLOYEE ---------- */
/* ---------- UPDATE EMPLOYEE ---------- */
router.post(
  '/updateEmployee',
  multerFieldsSafe([
    { name: 'profilePhoto', maxCount: 1 },
    { name: 'bankAccountDocument', maxCount: 1 },
    { name: 'panFront', maxCount: 1 }, { name: 'panBack', maxCount: 1 },
    { name: 'aadhaarFront', maxCount: 1 }, { name: 'aadhaarBack', maxCount: 1 },
    { name: 'offerLetter', maxCount: 1 },
    { name: 'mastersDocument', maxCount: 1 }, { name: 'bachelorsDocument', maxCount: 1 },
    { name: 'intermediateDocument', maxCount: 1 }, { name: 'highSchoolDocument', maxCount: 1 }
  ]),
  async (req, res) => {
    const userEmail = getUserEmail(req);
    const createdByName = getCreatedByName(userEmail);

    try {
      const { 
        id, assets,
        // === EXTRACT FAMILY FIELDS FROM BODY ===
        familyName1, familyRelation1, familyContact1, familyAddress1,
        familyName2, familyRelation2, familyContact2, familyAddress2,
        familyName3, familyRelation3, familyContact3, familyAddress3,
        familyName4, familyRelation4, familyContact4, familyAddress4,
        ...updates 
      } = req.body;

      if (!id) return res.status(400).json({ Success: false, Message: 'Employee id required' });

      const pool = await poolPromise;
      const existing = (await pool.request().input('id', sql.Int, id)
        .query('SELECT * FROM employeeData WHERE id = @id')).recordset[0];
      if (!existing) return res.status(404).json({ Success: false, Message: 'Employee not found' });

      let assetsJson = existing.assets;
      if (assets !== undefined) {
        assetsJson = parseAssets(assets, req);
      }

      const fileMap = {
        profilePhoto: getFileOrUrl('profilePhoto', req) || existing.profilePhoto,
        bankAccountDocument: getFileOrUrl('bankAccountDocument', req) || existing.bankAccountDocument,
        panFront: getFileOrUrl('panFront', req) || existing.panFront,
        panBack: getFileOrUrl('panBack', req) || existing.panBack,
        aadhaarFront: getFileOrUrl('aadhaarFront', req) || existing.aadhaarFront,
        aadhaarBack: getFileOrUrl('aadhaarBack', req) || existing.aadhaarBack,
        offerLetter: getFileOrUrl('offerLetter', req) || existing.offerLetter,
        mastersDocument: getFileOrUrl('mastersDocument', req) || existing.mastersDocument,
        bachelorsDocument: getFileOrUrl('bachelorsDocument', req) || existing.bachelorsDocument,
        intermediateDocument: getFileOrUrl('intermediateDocument', req) || existing.intermediateDocument,
        highSchoolDocument: getFileOrUrl('highSchoolDocument', req) || existing.highSchoolDocument
      };

      const sets = [];
      const params = { id: parseInt(id, 10) };

      const addIfChanged = (col, val, cur = existing[col]) => {
        const newVal = val === undefined ? cur : (val || null);
        if (newVal !== cur) {
          sets.push(`${col} = @${col}`);
          params[col] = newVal;
        }
      };

      // Text fields from `updates`
      Object.keys(updates).forEach(k => addIfChanged(k, updates[k]));

      // File fields
      Object.keys(fileMap).forEach(k => {
        if (req.files?.[k] || (req.body[k] && req.body[k] !== existing[k])) {
          sets.push(`${k} = @${k}`);
          params[k] = fileMap[k];
        }
      });

      // Assets
      if (assetsJson !== existing.assets) { 
        sets.push('assets = @assets'); 
        params.assets = assetsJson; 
      }

      // === FAMILY FIELDS: NOW PROPERLY UPDATED ===
      const familyFields = [
        ['familyName1', familyName1],       ['familyRelation1', familyRelation1], 
        ['familyContact1', familyContact1], ['familyAddress1', familyAddress1],
        ['familyName2', familyName2],       ['familyRelation2', familyRelation2], 
        ['familyContact2', familyContact2], ['familyAddress2', familyAddress2],
        ['familyName3', familyName3],       ['familyRelation3', familyRelation3], 
        ['familyContact3', familyContact3], ['familyAddress3', familyAddress3],
        ['familyName4', familyName4],       ['familyRelation4', familyRelation4], 
        ['familyContact4', familyContact4], ['familyAddress4', familyAddress4]
      ];

      familyFields.forEach(([col, val]) => addIfChanged(col, val));

      if (!sets.length) return res.status(400).json({ Success: false, Message: 'No fields to update' });

      const sqlQuery = `UPDATE employeeData SET ${sets.join(', ')} WHERE id = @id; SELECT * FROM employeeData WHERE id = @id;`;
      const request = pool.request();
      Object.entries(params).forEach(([k, v]) => {
        const type = k === 'id' ? sql.Int : (k === 'isActive' ? sql.Bit : sql.NVarChar);
        request.input(k, type, v);
      });

      const result = await request.query(sqlQuery);
      const updated = result.recordset[0];
      updated.assets = updated.assets ? JSON.parse(updated.assets) : null;

      await saveLog(req, "UPDATE_EMPLOYEE", "Employee", { employeeId: id, updatedFields: sets.map(s => s.split('=')[0].trim()) });

      const managerEmail = await pool.request()
        .input('name', sql.NVarChar, updated.reportingManager)
        .query(`SELECT email FROM employeeData WHERE fullName = @name AND isActive = 1`)
        .then(r => r.recordset[0]?.email);

      await sendEmailNotification(
        managerEmail || userEmail,
        managerEmail ? [userEmail] : [],
        `Employee Updated: ${updated.fullName} by ${createdByName}`,
        `ID: ${id}\nFields: ${sets.map(s => s.split('=')[0].trim()).join(', ')}`
      );

      res.json({ Success: true, Message: 'Employee updated', Data: updated });
    } catch (err) {
      await saveLog(req, "UPDATE_EMPLOYEE_FAILED", "Employee", { employeeId: req.body.id, error: err.message });
      console.error('updateEmployee error:', err);
      res.status(500).json({ Success: false, Message: 'Failed to update employee', Error: err.message });
    }
  }
);
/* ---------- GET ALL ---------- */
router.get('/getAll', async (req, res) => {
  try {
    const pool = await poolPromise;
    const { recordset } = await pool.request().query('SELECT * FROM employeeData');
    recordset.forEach(r => r.assets = r.assets ? JSON.parse(r.assets) : null);

    await saveLog(req, "FETCH_ALL_EMPLOYEES", "Employee", { recordCount: recordset.length });
    res.json({ Success: true, Data: recordset });
  } catch (err) {
    await saveLog(req, "FETCH_ALL_EMPLOYEES_FAILED", "Employee", { error: err.message });
    console.error('getAll error:', err);
    res.status(500).json({ Success: false, Message: 'Failed to fetch employees', Error: err.message });
  }
});

/* ---------- GET BY employeeId ---------- */
router.get('/employee/:employeeId', async (req, res) => {
  try {
    const pool = await poolPromise;
    const { recordset } = await pool.request()
      .input('employeeId', sql.NVarChar, req.params.employeeId)
      .query('SELECT * FROM employeeData WHERE employeeId = @employeeId');

    if (!recordset.length) {
      await saveLog(req, "FETCH_EMPLOYEE_BY_ID", "Employee", { employeeId: req.params.employeeId, found: false });
      return res.status(404).json({ Success: false, Message: 'Employee not found' });
    }

    const emp = recordset[0];
    emp.assets = emp.assets ? JSON.parse(emp.assets) : null;

    await saveLog(req, "FETCH_EMPLOYEE_BY_ID", "Employee", { employeeId: req.params.employeeId, found: true });
    res.json({ Success: true, Data: emp });
  } catch (err) {
    await saveLog(req, "FETCH_EMPLOYEE_BY_ID_FAILED", "Employee", { employeeId: req.params.employeeId, error: err.message });
    console.error('getById error:', err);
    res.status(500).json({ Success: false, Message: 'Failed to fetch employee', Error: err.message });
  }
});

/* ---------- DELETE ---------- */
router.post('/deleteEmployee', async (req, res) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).json({ Success: false, Message: 'id required' });

    const pool = await poolPromise;
    const { rowsAffected } = await pool.request()
      .input('id', sql.Int, id)
      .query('DELETE FROM employeeData WHERE id = @id');

    if (!rowsAffected[0]) {
      await saveLog(req, "DELETE_EMPLOYEE", "Employee", { employeeId: id, found: false });
      return res.status(404).json({ Success: false, Message: 'Employee not found' });
    }

    await saveLog(req, "DELETE_EMPLOYEE", "Employee", { employeeId: id, found: true });
    res.json({ Success: true, Message: 'Employee deleted' });
  } catch (err) {
    await saveLog(req, "DELETE_EMPLOYEE_FAILED", "Employee", { employeeId: req.body.id, error: err.message });
    console.error('delete error:', err);
    res.status(500).json({ Success: false, Message: 'Failed to delete employee', Error: err.message });
  }
});

module.exports = router;