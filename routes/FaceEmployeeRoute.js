const express = require('express');
const { registerEmployee, getAllFaceDescriptors } = require('../models/faceEmployee');
const router = express.Router();

router.post('/register', async (req, res) => {
  const { name, empId, email, faceDescriptor, registrationImage, createdBy } = req.body; // registrationImage optional
  try {
    if (!name || !empId || !email || !faceDescriptor || !createdBy) {
      return res.status(400).json({ message: 'Missing required fields' });
    }
    if (!Array.isArray(faceDescriptor) || faceDescriptor.length === 0) {
      return res.status(400).json({ message: 'Invalid faceDescriptor: must be a non-empty array' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: 'Invalid email format' });
    }
    if (registrationImage && typeof registrationImage !== 'string') {
      return res.status(400).json({ message: 'Invalid registrationImage: must be base64 string' });
    }
    const result = await registerEmployee(name, empId, email, faceDescriptor, registrationImage);
    res.status(201).json(result);
  } catch (err) {
    console.error('Registration Error:', err);
    if (err.message.includes('Invalid')) {
      return res.status(400).json({ message: err.message });
    }
    res.status(500).json({ message: 'Failed to register employee', error: err.message });
  }
});

router.get('/descriptors', async (req, res) => {
  try {
    const descriptors = await getAllFaceDescriptors();
    res.json(descriptors.map(({ id, empId, email, name, faceDescriptor, registrationImage }) => ({ 
      id, 
      empId,
      email,
      name,
      faceDescriptor: Array.from(faceDescriptor), 
      registrationImage // Include if present
    })));
  } catch (err) {
    console.error('Error fetching descriptors:', err);
    res.status(500).json({ message: 'Failed to fetch descriptors', error: err.message });
  }
});

// Optional: Route to update registrationImage for existing employee
router.patch('/:id/registration-image', async (req, res) => {
  const { id } = req.params;
  const { registrationImage } = req.body;
  try {
    if (!registrationImage) {
      return res.status(400).json({ message: 'Missing registrationImage' });
    }
    // Fetch existing to get name, empId, email (or require in body)
    const pool = await require('../models/faceEmployee').poolPromise;
    const existing = await pool.request().input('Id', sql.Int, id).query('SELECT Name, EmpId, Email FROM faceEmp WHERE Id = @Id');
    if (existing.recordset.length === 0) {
      return res.status(404).json({ message: 'Employee not found' });
    }
    const { Name, EmpId, Email } = existing.recordset[0];
    // Dummy descriptor to satisfy registerEmployee (fetch real one if needed)
    const dummyDescriptor = [0.5]; // Replace with actual if updating
    await registerEmployee(Name, EmpId, Email, dummyDescriptor, registrationImage);
    res.json({ message: 'Registration image updated' });
  } catch (err) {
    console.error('Update Image Error:', err);
    res.status(500).json({ message: 'Failed to update image', error: err.message });
  }
});

module.exports = router;