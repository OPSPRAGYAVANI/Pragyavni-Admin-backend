const express = require('express');
const sql = require('mssql');
const poolPromise = require('../models/Invoice.js');
const router = express.Router();
const { sendEmailNotification } = require('../email/emailService');
const { saveLog } = require('../utils/logs');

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
      .input('email', sql.NVarChar, userEmail)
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
      .input('name', sql.NVarChar, reportingManagerName)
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
    console.error('Error fetching reporting manager:', error);
    return null;
  }
};

// Helper function to update project invoice numbers
const updateProjectInvoiceNumbers = async (pool, projectIds, invoiceNo, action = 'add') => {
  if (!projectIds) return;

  // Parse projectIds (handle comma-separated, JSON array, or single value)
  let pidArray = [];
  if (typeof projectIds === 'string') {
    try {
      // Try parsing as JSON first
      pidArray = JSON.parse(projectIds);
      if (!Array.isArray(pidArray)) {
        pidArray = [pidArray];
      }
    } catch {
      // Fall back to comma-separated
      pidArray = projectIds.split(',').map(p => p.trim()).filter(Boolean);
    }
  } else if (Array.isArray(projectIds)) {
    pidArray = projectIds;
  }

  // Update each project
  for (const pid of pidArray) {
    try {
      if (action === 'add') {
        await pool.request()
          .input('projectID', sql.NVarChar, pid)
          .input('invoiceNo', sql.NVarChar, invoiceNo)
          .query('UPDATE projects SET invoiceNo = @invoiceNo WHERE projectID = @projectID');
        console.log(`✅ Updated project ${pid} with invoice ${invoiceNo}`);
      } else if (action === 'remove') {
        await pool.request()
          .input('projectID', sql.NVarChar, pid)
          .input('invoiceNo', sql.NVarChar, invoiceNo)
          .query('UPDATE projects SET invoiceNo = NULL WHERE projectID = @projectID AND invoiceNo = @invoiceNo');
        console.log(`✅ Removed invoice ${invoiceNo} from project ${pid}`);
      }
    } catch (error) {
      console.error(`❌ Failed to update project ${pid}:`, error.message);
    }
  }
};


// Function to generate the next invoice number
const generateInvoiceNumber = async (pool) => {
  try {
    const result = await pool
      .request()
      .query('SELECT TOP 1 invoiceNo FROM invoices ORDER BY id DESC');

    // ✅ Indian Financial Year Logic
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1; // Jan = 1

    const fyStartYear = month >= 4 ? year : year - 1;
    const fyEndYear = fyStartYear + 1;

    const financialYear = `${fyStartYear}-${fyEndYear.toString().slice(-2)}`;

    let nextNumber = 140;

    if (result.recordset.length > 0) {
      const lastInvoiceNo = result.recordset[0].invoiceNo;

      const match = lastInvoiceNo.match(/^PS\/(\d{4}-\d{2})-(\d{4})$/);

      if (match) {
        const lastFY = match[1];
        const lastNumber = parseInt(match[2], 10);

        // ✅ Same Financial Year → increment
        if (lastFY === financialYear) {
          nextNumber = lastNumber + 1;
        }
        // ✅ New Financial Year → reset
        else {
          nextNumber = 140;
        }
      }
    }

    return `PS/${financialYear}-${nextNumber.toString().padStart(4, '0')}`;
  } catch (error) {
    console.error('Error generating invoice number:', error);
    throw error;
  }
};


// ====================== ADD INVOICE (UPDATED WITH DUE DATE AND PLACE OF SUPPLY) ======================
router.post('/addInvoice', async (req, res) => {
  try {
    const {
      invoiceDate,
      dueDate, // Added dueDate
      customer,
      shippingAddress,
      email,
      contact,
      orderNo,
      projectId,
      boqNo,
      materialDetails,
      invoiceFormat,
      terms,
      items,
      CreatedBy,
      GST,
      GSTNo,
      placeOfSupply, // Added placeOfSupply
      status = 'Draft' // Default 'Draft', can be 'Sent'
    } = req.body;

    console.log('Received payload:', req.body);

    if (
      !invoiceDate ||
      !dueDate || // Added dueDate validation
      !customer ||
      !shippingAddress ||
      !orderNo ||
      !projectId ||
      !boqNo ||
      !invoiceFormat ||
      !items ||
      !placeOfSupply // Added placeOfSupply validation
    ) {
      console.log('Validation failed: Missing required fields');
      return res.status(400).json({ message: 'Please fill all required fields' });
    }

    if (contact && !/^[6-9]\d{9}$/.test(contact)) {
      return res.status(400).json({ message: 'Contact Number must be 10 digits starting with 6-9' });
    }

    // Validate status
    if (status && !['Draft', 'Sent'].includes(status)) {
      return res.status(400).json({ message: 'Status must be either "Draft" or "Sent"' });
    }

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);
    const itemsString = JSON.stringify(items);
    const pool = await poolPromise;
    const invoiceNo = await generateInvoiceNumber(pool);

    const result = await pool
      .request()
      .input('invoiceNo', invoiceNo)
      .input('invoiceDate', invoiceDate)
      .input('dueDate', dueDate)
      .input('customer', customer)
      .input('shippingAddress', shippingAddress)
      .input('email', email || null)
      .input('contact', contact || null)
      .input('orderNo', orderNo)
      .input('projectId', projectId)
      .input('boqNo', boqNo)
      .input('materialDetails', materialDetails || null)
      .input('invoiceFormat', invoiceFormat)
      .input('terms', terms || null)
      .input('items', itemsString)
      .input('CreatedBy', userEmail)
      .input('GST', GST || null)
      .input('GSTNo', GSTNo || null)
      .input('placeOfSupply', placeOfSupply)
      .input('status', status)
      .query(`
    DECLARE @InsertedInvoices TABLE (id INT);

    INSERT INTO invoices (
      invoiceNo, invoiceDate, dueDate, customer, shippingAddress, email, contact,
      orderNo, projectId, boqNo, materialDetails, invoiceFormat, terms, items,
      CreatedBy, GST, GSTNo, placeOfSupply, status
    )
    OUTPUT INSERTED.id INTO @InsertedInvoices
    VALUES (
      @invoiceNo, @invoiceDate, @dueDate, @customer, @shippingAddress, @email, @contact,
      @orderNo, @projectId, @boqNo, @materialDetails, @invoiceFormat, @terms, @items,
      @CreatedBy, @GST, @GSTNo, @placeOfSupply, @status
    );

    SELECT id FROM @InsertedInvoices;
  `);

    const invoiceId = result.recordset[0].id;

    await saveLog(req, "CREATE_INVOICE", "Invoice", {
      invoiceId,
      invoiceNo,
      customer,
      projectId,
      status,
      placeOfSupply
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const subject = `New Invoice ${status === 'Sent' ? 'Sent' : 'Created (Draft)'}: ${invoiceNo} by ${createdByName}`;
      const description = `Invoice ${status === 'Sent' ? 'Sent' : 'Created (Draft)'}: ${customer || 'N/A'}\nCreated By: ${createdByName || 'N/A'}\nInvoice ID: ${invoiceId}\nStatus: ${status}\nPlace of Supply: ${placeOfSupply}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error('Error sending email notification:', emailError.message);
    }

    // Update associated projects with this invoice number
    try {
      await updateProjectInvoiceNumbers(pool, projectId, invoiceNo, 'add');
    } catch (projectUpdateError) {
      console.error('Error updating project invoice numbers:', projectUpdateError.message);
    }


    res.status(201).json({
      message: 'Invoice added successfully!',
      data: { id: invoiceId, invoiceNo, CreatedBy: userEmail, status, placeOfSupply, ...req.body },
    });
  } catch (error) {
    await saveLog(req, "CREATE_INVOICE_FAILED", "Invoice", {
      customer: req.body.customer,
      projectId: req.body.projectId,
      placeOfSupply: req.body.placeOfSupply,
      error: error.message,
    });
    console.error('Error adding invoice:', error);
    res.status(500).json({ message: 'Failed to add invoice', error: error.message });
  }
});

// ====================== ALL OTHER ROUTES REMAIN UNCHANGED ======================

// Add payment
router.post('/addPayment', async (req, res) => {
  try {
    const {
      invoiceId,
      invoiceNo,
      paymentDate,
      utrReference,
      amount,
      paymentMode,
      CreatedBy
    } = req.body;

    if (!invoiceId || !paymentDate || !utrReference || !amount || !paymentMode) {
      return res.status(400).json({ Success: false, Message: 'Please fill all required fields' });
    }

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const pool = await poolPromise;

    // Verify invoice exists
    const invoiceCheck = await pool
      .request()
      .input('id', sql.Int, invoiceId)
      .query('SELECT id, customer, status FROM invoices WHERE id = @id');

    if (invoiceCheck.recordset.length === 0) {
      return res.status(404).json({ Success: false, Message: 'Invoice not found' });
    }

    const result = await pool
      .request()
      .input('invoiceId', sql.Int, invoiceId)
      .input('paymentDate', sql.NVarChar, paymentDate)
      .input('utrReference', sql.NVarChar, utrReference)
      .input('amount', sql.Decimal(18, 2), amount)
      .input('paymentMode', sql.NVarChar, paymentMode)
      .input('CreatedBy', sql.NVarChar, userEmail)
      .query(`
        INSERT INTO payments (
          invoiceId, paymentDate, utrReference, amount, paymentMode, CreatedBy
        )
        OUTPUT INSERTED.id
        VALUES (
          @invoiceId, @paymentDate, @utrReference, @amount, @paymentMode, @CreatedBy
        )
      `);

    const paymentId = result.recordset[0].id;

    await saveLog(req, "CREATE_PAYMENT", "Payment", {
      paymentId,
      invoiceId,
      invoiceNo,
      amount,
      paymentMode
    });

    // Update invoice status to 'Paid' if total payments match or exceed invoice amount
    const paymentsResult = await pool
      .request()
      .input('invoiceId', sql.Int, invoiceId)
      .query('SELECT SUM(amount) as totalPaid FROM payments WHERE invoiceId = @invoiceId');

    const totalPaid = paymentsResult.recordset[0].totalPaid || 0;

    // Get invoice total
    const invoiceResult = await pool
      .request()
      .input('id', sql.Int, invoiceId)
      .query('SELECT items FROM invoices WHERE id = @id');

    if (invoiceResult.recordset.length > 0) {
      const items = JSON.parse(invoiceResult.recordset[0].items);
      const invoiceTotal = items.reduce((sum, item) => sum + (item.total || 0), 0);

      if (totalPaid >= invoiceTotal) {
        await pool
          .request()
          .input('id', sql.Int, invoiceId)
          .query('UPDATE invoices SET status = \'Paid\' WHERE id = @id');
      }
    }

    res.status(201).json({
      Success: true,
      Message: 'Payment recorded successfully!',
      data: { id: paymentId, invoiceId, ...req.body },
    });
  } catch (error) {
    await saveLog(req, "CREATE_PAYMENT_FAILED", "Payment", {
      invoiceId: req.body.invoiceId,
      amount: req.body.amount,
      error: error.message,
    });
    console.error('Error adding payment:', error);
    res.status(500).json({ Success: false, Message: 'Failed to record payment', Error: error.message });
  }
});


router.post('/updatePayment', async (req, res) => {
  try {
    const {
      paymentId,
      paymentDate,
      utrReference,
      amount,
      paymentMode,
      CreatedBy
    } = req.body;

    if (!paymentId || !paymentDate || !utrReference || !amount || !paymentMode) {
      return res.status(400).json({ Success: false, Message: 'All fields are required' });
    }

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const pool = await poolPromise;

    // Check if payment exists
    const paymentCheck = await pool.request()
      .input('id', sql.Int, paymentId)
      .query('SELECT invoiceId FROM payments WHERE id = @id');

    if (paymentCheck.recordset.length === 0) {
      return res.status(404).json({ Success: false, Message: 'Payment not found' });
    }

    const { invoiceId } = paymentCheck.recordset[0];

    // Update payment
    await pool.request()
      .input('id', sql.Int, paymentId)
      .input('paymentDate', sql.NVarChar, paymentDate)
      .input('utrReference', sql.NVarChar, utrReference)
      .input('amount', sql.Decimal(18, 2), amount)
      .input('paymentMode', sql.NVarChar, paymentMode) // Fixed typo from NVarhcar to NVarChar
      .input('CreatedBy', sql.NVarChar, userEmail)
      .query(`
        UPDATE payments SET
          paymentDate = @paymentDate,
          utrReference = @utrReference,
          amount = @amount,
          paymentMode = @paymentMode,
          CreatedBy = @CreatedBy
        WHERE id = @id
      `);

    // Recalculate totalPaid and update invoice status
    const totalPaidResult = await pool.request()
      .input('invoiceId', sql.Int, invoiceId)
      .query('SELECT ISNULL(SUM(amount), 0) as totalPaid FROM payments WHERE invoiceId = @invoiceId');

    const totalPaid = totalPaidResult.recordset[0].totalPaid;

    const invoiceResult = await pool.request()
      .input('id', sql.Int, invoiceId)
      .query('SELECT items FROM invoices WHERE id = @id');

    let newStatus = 'Draft';
    if (invoiceResult.recordset.length > 0) {
      const items = JSON.parse(invoiceResult.recordset[0].items || '[]');
      const invoiceTotal = items.reduce((sum, item) => sum + (Number(item.total) || 0), 0);

      newStatus = totalPaid >= invoiceTotal ? 'Paid' : totalPaid > 0 ? 'Partially Paid' : 'Draft';
    }

    await pool.request()
      .input('id', sql.Int, invoiceId)
      .input('status', sql.NVarChar, newStatus)
      .query('UPDATE invoices SET status = @status WHERE id = @id');

    await saveLog(req, "UPDATE_PAYMENT", "Payment", {
      paymentId,
      invoiceId,
      oldAmount: 'unknown',
      newAmount: amount,
      utrReference,
      paymentMode
    });

    res.status(200).json({
      Success: true,
      Message: 'Payment updated successfully!',
      data: { paymentId, invoiceId, totalPaid, newStatus }
    });
  } catch (error) {
    await saveLog(req, "UPDATE_PAYMENT_FAILED", "Payment", {
      paymentId: req.body.paymentId,
      error: error.message
    });
    console.error('Error updating payment:', error);
    res.status(500).json({ Success: false, Message: 'Failed to update payment', Error: error.message });
  }
});

// Get all invoices with payment information
router.get('/getAll', async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT i.*, 
             (SELECT ISNULL(SUM(p.amount), 0) FROM payments p WHERE p.invoiceId = i.id) as totalPaid,
             (SELECT ISNULL(COUNT(*), 0) FROM payments p WHERE p.invoiceId = i.id) as paymentCount
      FROM invoices i 
      ORDER BY i.id DESC
    `);

    const parsedInvoices = result.recordset.map((i) => {
      try {
        return {
          ...i,
          items: JSON.parse(i.items),
          status: i.status || 'Draft',
          totalPaid: i.totalPaid || 0,
          paymentCount: i.paymentCount || 0,
          placeOfSupply: i.placeOfSupply || '' // Added placeOfSupply
        };
      } catch (parseError) {
        console.error('Error parsing items for invoice', i.id, parseError);
        return {
          ...i,
          items: [],
          status: i.status || 'Draft',
          totalPaid: i.totalPaid || 0,
          paymentCount: i.paymentCount || 0,
          placeOfSupply: i.placeOfSupply || '' // Added placeOfSupply
        };
      }
    });

    await saveLog(req, "FETCH_ALL_INVOICES", "Invoice", {
      recordCount: parsedInvoices.length,
    });

    res.status(200).json({ Success: true, Data: parsedInvoices });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_INVOICES_FAILED", "Invoice", {
      error: error.message,
    });
    console.error('Error fetching invoices:', error);
    res.status(500).json({ Success: false, Message: 'Failed to fetch invoices', Error: error.message });
  }
});

// Get payments for an invoice
router.get('/getPayments/:invoiceId', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    const pool = await poolPromise;

    const result = await pool
      .request()
      .input('invoiceId', sql.Int, invoiceId)
      .query('SELECT * FROM payments WHERE invoiceId = @invoiceId ORDER BY CreatedAt DESC');

    await saveLog(req, "FETCH_PAYMENTS_FOR_INVOICE", "Payment", {
      invoiceId,
      recordCount: result.recordset.length,
    });

    res.status(200).json({ Success: true, Data: result.recordset });
  } catch (error) {
    await saveLog(req, "FETCH_PAYMENTS_FOR_INVOICE_FAILED", "Payment", {
      invoiceId: req.params.invoiceId,
      error: error.message,
    });
    console.error('Error fetching payments:', error);
    res.status(500).json({ Success: false, Message: 'Failed to fetch payments', Error: error.message });
  }
});

// Get invoices by customer name
router.get('/customer/:customerName', async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool
      .request()
      .input('customerName', req.params.customerName)
      .query(`
        SELECT i.*, 
               (SELECT ISNULL(SUM(p.amount), 0) FROM payments p WHERE p.invoiceId = i.id) as totalPaid,
               (SELECT ISNULL(COUNT(*), 0) FROM payments p WHERE p.invoiceId = i.id) as paymentCount
        FROM invoices i 
        WHERE customer = @customerName 
        ORDER BY i.id DESC
      `);

    if (result.recordset.length === 0) {
      await saveLog(req, "FETCH_INVOICES_BY_CUSTOMER", "Invoice", {
        customerName: req.params.customerName,
        found: false,
      });
      return res.status(404).json({ Success: false, Message: 'No invoices found for this customer' });
    }

    const parsedRows = result.recordset.map((r) => {
      try {
        return {
          ...r,
          items: JSON.parse(r.items),
          status: r.status || 'Draft',
          totalPaid: r.totalPaid || 0,
          paymentCount: r.paymentCount || 0,
          placeOfSupply: r.placeOfSupply || '' // Added placeOfSupply
        };
      } catch (parseError) {
        console.error('Error parsing items for invoice', r.id, parseError);
        return {
          ...r,
          items: [],
          status: r.status || 'Draft',
          totalPaid: r.totalPaid || 0,
          paymentCount: r.paymentCount || 0,
          placeOfSupply: r.placeOfSupply || '' // Added placeOfSupply
        };
      }
    });

    await saveLog(req, "FETCH_INVOICES_BY_CUSTOMER", "Invoice", {
      customerName: req.params.customerName,
      recordCount: parsedRows.length,
      found: true,
    });

    res.status(200).json({ Success: true, Data: parsedRows });
  } catch (error) {
    await saveLog(req, "FETCH_INVOICES_BY_CUSTOMER_FAILED", "Invoice", {
      customerName: req.params.customerName,
      error: error.message,
    });
    console.error('Error fetching invoices for customer:', error);
    res.status(500).json({ Success: false, Message: 'Failed to fetch invoices', Error: error.message });
  }
});

// Update invoice
router.post('/updateInvoice', async (req, res) => {
  try {
    const {
      id,
      invoiceDate,
      dueDate, // Added dueDate
      customer,
      shippingAddress,
      email,
      contact,
      orderNo,
      projectId,
      boqNo,
      materialDetails,
      invoiceFormat,
      terms,
      items,
      CreatedBy,
      GST,
      GSTNo,
      placeOfSupply, // Added placeOfSupply
      status = 'Draft'
    } = req.body;

    if (!id) {
      return res.status(400).json({ Success: false, Message: 'Invoice ID is required' });
    }
    if (
      !invoiceDate ||
      !dueDate || // Added dueDate validation
      !customer ||
      !shippingAddress ||
      !orderNo ||
      !projectId ||
      !boqNo ||
      !invoiceFormat ||
      !items ||
      !placeOfSupply // Added placeOfSupply validation
    ) {
      return res.status(400).json({ Success: false, Message: 'Missing required fields' });
    }

    if (contact && !/^[6-9]\d{9}$/.test(contact)) {
      return res.status(400).json({ Success: false, Message: 'Contact Number must be 10 digits starting with 6-9' });
    }

    if (status && !['Draft', 'Sent'].includes(status)) {
      return res.status(400).json({ Success: false, Message: 'Status must be either "Draft" or "Sent"' });
    }

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);
    const itemsString = JSON.stringify(items);

    const pool = await poolPromise;
    const existingInvoice = await pool
      .request()
      .input('id', id)
      .query('SELECT invoiceNo, status, projectId FROM invoices WHERE id = @id');

    if (existingInvoice.recordset.length === 0) {
      await saveLog(req, "UPDATE_INVOICE", "Invoice", { invoiceId: id, found: false });
      return res.status(404).json({ Success: false, Message: 'Invoice not found' });
    }

    const { invoiceNo, status: oldStatus, projectId: oldProjectId } = existingInvoice.recordset[0];

    await pool
      .request()
      .input('id', id)
      .input('invoiceNo', invoiceNo)
      .input('invoiceDate', invoiceDate)
      .input('dueDate', dueDate) // Added dueDate
      .input('customer', customer)
      .input('shippingAddress', shippingAddress)
      .input('email', email || null)
      .input('contact', contact || null)
      .input('orderNo', orderNo)
      .input('projectId', projectId)
      .input('boqNo', boqNo)
      .input('materialDetails', materialDetails || null)
      .input('invoiceFormat', invoiceFormat)
      .input('terms', terms || null)
      .input('items', itemsString)
      .input('CreatedBy', userEmail)
      .input('GST', GST || null)
      .input('GSTNo', GSTNo || null)
      .input('placeOfSupply', placeOfSupply) // Added placeOfSupply
      .input('status', status)
      .query(`
        UPDATE invoices SET
          invoiceNo = @invoiceNo,
          invoiceDate = @invoiceDate,
          dueDate = @dueDate,
          customer = @customer,
          shippingAddress = @shippingAddress,
          email = @email,
          contact = @contact,
          orderNo = @orderNo,
          projectId = @projectId,
          boqNo = @boqNo,
          materialDetails = @materialDetails,
          invoiceFormat = @invoiceFormat,
          terms = @terms,
          items = @items,
          CreatedBy = @CreatedBy,
          GST = @GST,
          GSTNo = @GSTNo,
          placeOfSupply = @placeOfSupply,
          status = @status
        WHERE id = @id
      `);

    await saveLog(req, "UPDATE_INVOICE", "Invoice", {
      invoiceId: id,
      invoiceNo,
      customer,
      projectId,
      oldStatus,
      newStatus: status,
      placeOfSupply,
      found: true,
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const action = status === 'Sent' ? 'Sent' : 'Updated (Draft)';
      const subject = `Invoice ${action}: ${invoiceNo} by ${createdByName}`;
      const description = `Invoice ${action}: ${customer || 'N/A'}\nUpdated By: ${createdByName || 'N/A'}\nInvoice ID: ${id}\nStatus: ${status}\nPlace of Supply: ${placeOfSupply}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error('Error sending email notification:', emailError.message);
    }

    // Update projects if projectId changed
    try {
      // Remove invoice from old projects if projectId changed
      if (oldProjectId && oldProjectId !== projectId) {
        await updateProjectInvoiceNumbers(pool, oldProjectId, invoiceNo, 'remove');
      }
      // Add invoice to new/current projects
      if (projectId) {
        await updateProjectInvoiceNumbers(pool, projectId, invoiceNo, 'add');
      }
    } catch (projectUpdateError) {
      console.error('Error updating project invoice numbers:', projectUpdateError.message);
    }


    res.status(200).json({
      Success: true,
      Message: 'Invoice updated successfully!',
      data: { id, invoiceNo, CreatedBy: userEmail, status, placeOfSupply, ...req.body },
    });
  } catch (error) {
    await saveLog(req, "UPDATE_INVOICE_FAILED", "Invoice", {
      invoiceId: req.body.id,
      customer: req.body.customer,
      projectId: req.body.projectId,
      placeOfSupply: req.body.placeOfSupply,
      error: error.message,
    });
    console.error('Error updating invoice:', error);
    res.status(500).json({ Success: false, Message: 'Failed to update invoice', Error: error.message });
  }
});

// ====================== DELETE INVOICE (UPDATED WITH TRANSACTION) ======================
router.post('/deleteInvoice', async (req, res) => {
  const { id } = req.body;
  if (!id) {
    return res.status(400).json({ Success: false, Message: 'Invoice ID is required' });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();

    // First, check if the invoice exists and get its details
    const invoiceCheck = await transaction.request()
      .input('id', sql.Int, id)
      .query('SELECT id, invoiceNo, projectId FROM invoices WHERE id = @id');

    if (invoiceCheck.recordset.length === 0) {
      await transaction.rollback();
      await saveLog(req, "DELETE_INVOICE", "Invoice", { invoiceId: id, found: false });
      return res.status(404).json({ Success: false, Message: 'Invoice not found' });
    }

    // Delete payments associated with the invoice
    await transaction.request()
      .input('id', sql.Int, id)
      .query('DELETE FROM payments WHERE invoiceId = @id');

    // Delete the invoice
    const result = await transaction.request()
      .input('id', sql.Int, id)
      .query('DELETE FROM invoices WHERE id = @id');

    if (result.rowsAffected[0] === 0) {
      await transaction.rollback();
      await saveLog(req, "DELETE_INVOICE", "Invoice", { invoiceId: id, found: false });
      return res.status(404).json({ Success: false, Message: 'Invoice not found' });
    }

    // Commit the transaction
    await transaction.commit();

    // Clean up project references (outside transaction)
    const { invoiceNo, projectId } = invoiceCheck.recordset[0];
    if (projectId) {
      try {
        await updateProjectInvoiceNumbers(pool, projectId, invoiceNo, 'remove');
      } catch (projectUpdateError) {
        console.error('Error removing invoice from projects:', projectUpdateError.message);
      }
    }

    await saveLog(req, "DELETE_INVOICE", "Invoice", { invoiceId: id, found: true });
    res.status(200).json({ Success: true, Message: 'Invoice and associated payments deleted successfully!' });
  } catch (error) {
    await transaction.rollback();
    await saveLog(req, "DELETE_INVOICE_FAILED", "Invoice", {
      invoiceId: id,
      error: error.message,
    });
    console.error('Error deleting invoice:', error);
    res.status(500).json({ Success: false, Message: 'Failed to delete invoice', Error: error.message });
  }
});

// Get latest invoice number
router.get('/latestInvoiceNo', async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query('SELECT TOP 1 invoiceNo FROM invoices ORDER BY id DESC');

    if (result.recordset.length === 0) {
      const currentYear = new Date().getFullYear();
      const financialYear = `${currentYear}-${(currentYear + 1).toString().slice(-2)}`;
      const latestInvoiceNo = `PS/${financialYear}-0179`;
      await saveLog(req, "FETCH_LATEST_INVOICE_NO", "Invoice", { latestInvoiceNo, found: false });
      return res.status(200).json({ latestInvoiceNo });
    }

    const latestInvoiceNo = result.recordset[0].invoiceNo;
    await saveLog(req, "FETCH_LATEST_INVOICE_NO", "Invoice", { latestInvoiceNo, found: true });
    res.status(200).json({ latestInvoiceNo });
  } catch (error) {
    await saveLog(req, "FETCH_LATEST_INVOICE_NO_FAILED", "Invoice", { error: error.message });
    console.error('Error fetching latest invoice number:', error);
    res.status(500).json({ Success: false, Message: 'Failed to fetch latest invoice number', Error: error.message });
  }
});

module.exports = router;