const express = require("express");
const { poolPromise, upload } = require("../models/Project");
const router = express.Router();
const { getCreatedByName, getReportingManagerEmail, sendEmailNotification } = require("../email/emailService");
const sql = require('mssql');
const { saveLog } = require("../utils/logs");
const path = require('path'); // Added missing import
const fs = require('fs'); // Added missing import

// Add new project
router.post("/addproject", async (req, res) => {
    try {
        const {
            clientId, quotationNo, executorName, status, workDetails, workAddress,
            vendorCode, vendorName, contactNo, budget, budgetStatus, createdBy,
            startDate, endDate, pincode, sitepoc, sitepocnumber, invoiceNo, invoiceDate, invoiceAmount, poNumber
        } = req.body;

        const pool = await poolPromise;
        if (!pool) throw new Error("Database connection pool is not initialized");

        // Validate dates
        if (startDate && endDate) {
            const start = new Date(startDate);
            const end = new Date(endDate);
            if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
                return res.status(400).json({ message: "Invalid date range: End date must be after start date" });
            }
        }

        // Generate unique projectID
        let newProjectID;
        let isUnique = false;
        let attempt = 0;
        const maxAttempts = 10;

        while (!isUnique && attempt < maxAttempts) {
            const projectIdResult = await pool.request()
                .query("SELECT ISNULL(MAX(CAST(SUBSTRING(projectID, 4, 4) AS INT)), 557) + 1 AS count FROM projects WHERE projectID LIKE 'PID%'");
            const count = projectIdResult.recordset[0].count;
            newProjectID = `PID${String(count).padStart(4, '0')}`;

            const checkResult = await pool.request()
                .input('projectID', sql.NVarChar, newProjectID)
                .query("SELECT COUNT(*) AS count FROM projects WHERE projectID = @projectID");

            if (checkResult.recordset[0].count === 0) {
                isUnique = true;
            } else {
                attempt++;
            }
        }

        if (!isUnique) {
            throw new Error("Unable to generate a unique projectID after multiple attempts");
        }

        // Insert new project
        const result = await pool.request()
            .input('projectID', sql.NVarChar, newProjectID)
            .input('clientId', sql.NVarChar, clientId || null)
            .input('quotationNo', sql.NVarChar, quotationNo || null)
            .input('executorName', sql.NVarChar, executorName || null)
            .input('status', sql.NVarChar, status || null)
            .input('workDetails', sql.NVarChar, workDetails || null)
            .input('workAddress', sql.NVarChar, workAddress || null)
            .input('vendorCode', sql.NVarChar, vendorCode || null)
            .input('vendorName', sql.NVarChar, vendorName || null)
            .input('contactNo', sql.NVarChar, contactNo || null)
            .input('budget', sql.NVarChar, budget || null)
            .input('budgetStatus', sql.NVarChar, budgetStatus || null)
            .input('createdBy', sql.NVarChar, createdBy || null)
            .input('startDate', sql.Date, startDate || null)
            .input('endDate', sql.Date, endDate || null)
            .input('pincode', sql.NVarChar, pincode || null)
            .input('sitepoc', sql.NVarChar, sitepoc || null)
            .input('sitepocnumber', sql.NVarChar, sitepocnumber || null)
            .input('invoiceNo', sql.NVarChar, invoiceNo || null)
            .input('invoiceDate', sql.Date, invoiceDate || null)
            .input('invoiceAmount', sql.Decimal(18,2), invoiceAmount || null)
            .input('poNumber', sql.NVarChar, poNumber || null)
            .query(`
                INSERT INTO projects (
                    projectID, clientId, quotationNo, executorName, status, workDetails,
                    workAddress, vendorCode, vendorName, contactNo, budget, budgetStatus,
                    createdBy, startDate, endDate, pincode, sitepoc, sitepocnumber,
                    invoiceNo, invoiceDate, invoiceAmount, poNumber
                )
                OUTPUT INSERTED.id, INSERTED.projectID
                VALUES (
                    @projectID, @clientId, @quotationNo, @executorName, @status, @workDetails,
                    @workAddress, @vendorCode, @vendorName, @contactNo, @budget, @budgetStatus,
                    @createdBy, @startDate, @endDate, @pincode, @sitepoc, @sitepocnumber,
                    @invoiceNo, @invoiceDate, @invoiceAmount, @poNumber
                )
            `);

        const projectID = result.recordset[0].projectID;

        // Log project creation
        await saveLog(req, "CREATE_PROJECT", "Project", {
            projectID, clientId, executorName, status, budget, sitepoc,
            sitepocnumber, invoiceNo, invoiceDate, invoiceAmount, poNumber
        });

        // Send email notification
        const createdByName = getCreatedByName(createdBy || 'unknown@pragyavani.com');
        const reportingManagerEmail = await getReportingManagerEmail(createdBy || 'unknown@pragyavani.com', pool);
        const to = reportingManagerEmail || (createdBy || 'unknown@pragyavani.com');
        const cc = reportingManagerEmail ? [createdBy || 'unknown@pragyavani.com'] : [];
        const subject = `New Project Added: ${projectID}`;
        const description = `
            Project ID: ${projectID}
            Client ID: ${clientId || "N/A"}
            Quotation No: ${quotationNo || "N/A"}
            Executor Name: ${executorName || "N/A"}
            Status: ${status || "N/A"}
            Work Details: ${workDetails || "N/A"}
            Work Address: ${workAddress || "N/A"}
            Vendor Code: ${vendorCode || "N/A"}
            Vendor Name: ${vendorName || "N/A"}
            Contact No: ${contactNo || "N/A"}
            Budget: ${budget || "N/A"}
            Budget Status: ${budgetStatus || "N/A"}
            Start Date: ${startDate || "N/A"}
            End Date: ${endDate || "N/A"}
            Pincode: ${pincode || "N/A"}
            Site POC: ${sitepoc || "N/A"}
            Site POC Number: ${sitepocnumber || "N/A"}
            Invoice Number: ${invoiceNo || "N/A"}
            Invoice Date: ${invoiceDate || "N/A"}
            Invoice Amount: ${invoiceAmount || "N/A"}
            PO Number: ${poNumber || "N/A"}
            Created By: ${createdByName || "N/A"}
        `;

        await sendEmailNotification(to, cc, subject, description);

        res.status(201).json({
            message: "Project added successfully!",
            data: { id: result.recordset[0].id, projectID, ...req.body }
        });
    } catch (error) {
        await saveLog(req, "CREATE_PROJECT_FAILED", "Project", {
            clientId: req.body.clientId, executorName: req.body.executorName,
            status: req.body.status, budget: req.body.budget, sitepoc: req.body.sitepoc,
            sitepocnumber: req.body.sitepocnumber, invoiceNo: req.body.invoiceNo,
            invoiceDate: req.body.invoiceDate, invoiceAmount: req.body.invoiceAmount,
            poNumber: req.body.poNumber, error: error.message
        });
        console.error("Error adding project:", error.stack);
        res.status(500).json({ message: "Failed to add project", error: error.stack });
    }
});

// Get all projects
router.get("/getAll", async (req, res) => {
    try {
        const pool = await poolPromise;
        if (!pool) throw new Error("Database connection pool is not initialized");

        const result = await pool.request().query("SELECT * FROM projects");

        await saveLog(req, "FETCH_ALL_PROJECTS", "Project", {
            recordCount: result.recordset.length
        });

        res.status(200).json({ data: result.recordset });
    } catch (error) {
        await saveLog(req, "FETCH_ALL_PROJECTS_FAILED", "Project", {
            error: error.message
        });
        console.error("Error fetching projects:", error.stack);
        res.status(500).json({ message: "Failed to fetch projects", error: error.stack });
    }
});

// Get project by ID
router.get("/:id", async (req, res) => {
    try {
        const pool = await poolPromise;
        if (!pool) throw new Error("Database connection pool is not initialized");

        const result = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query("SELECT * FROM projects WHERE id = @id");

        if (result.recordset.length === 0) {
            await saveLog(req, "FETCH_PROJECT_BY_ID", "Project", {
                id: req.params.id,
                found: false
            });
            return res.status(404).json({ message: "Project not found" });
        }

        await saveLog(req, "FETCH_PROJECT_BY_ID", "Project", {
            id: req.params.id,
            projectID: result.recordset[0].projectID,
            found: true
        });

        res.status(200).json({ data: result.recordset[0] });
    } catch (error) {
        await saveLog(req, "FETCH_PROJECT_BY_ID_FAILED", "Project", {
            id: req.params.id,
            error: error.message
        });
        console.error("Error fetching project:", error.stack);
        res.status(500).json({ message: "Failed to fetch project", error: error.stack });
    }
});

// Update project with document upload support
router.post("/update", upload.any(), async (req, res) => {
    try {
        const {
            id, clientId, quotationNo, executorName, status, workDetails, workAddress,
            vendorCode, vendorName, contactNo, budget, budgetStatus,
            startDate, endDate, pincode, sitepoc, sitepocnumber, invoiceNo, invoiceDate, invoiceAmount, poNumber
        } = req.body;

        if (!id) {
            return res.status(400).json({ message: "Project ID is required" });
        }

        const pool = await poolPromise;
        if (!pool) throw new Error("Database connection pool is not initialized");

        // Get existing project data
        const existingProject = await pool.request()
            .input('id', sql.Int, id)
            .query("SELECT * FROM projects WHERE id = @id");

        if (existingProject.recordset.length === 0) {
            return res.status(404).json({ message: "Project not found" });
        }

        const projectData = existingProject.recordset[0];
        
        // Parse existing supporting documents
        let existingDocuments = [];
        if (projectData.supportingDocuments) {
            try {
                existingDocuments = JSON.parse(projectData.supportingDocuments);
            } catch (e) {
                console.error("Error parsing existing documents:", e);
            }
        }

        // Process uploaded files
        const uploadedFiles = req.files || [];
        const newDocumentPaths = [];

        for (const file of uploadedFiles) {
            // Create a relative path for the database
            const relativePath = path.join('uploads', 'project-documents', file.filename);
            newDocumentPaths.push(relativePath);
        }

        // Combine existing and new document paths
        const allDocuments = [...existingDocuments, ...newDocumentPaths];
        const documentsJson = allDocuments.length > 0 ? JSON.stringify(allDocuments) : null;

        // Update project with new data and document paths
        const result = await pool.request()
            .input('clientId', sql.NVarChar, clientId || null)
            .input('quotationNo', sql.NVarChar, quotationNo || null)
            .input('executorName', sql.NVarChar, executorName || null)
            .input('status', sql.NVarChar, status || null)
            .input('workDetails', sql.NVarChar, workDetails || null)
            .input('workAddress', sql.NVarChar, workAddress || null)
            .input('vendorCode', sql.NVarChar, vendorCode || null)
            .input('vendorName', sql.NVarChar, vendorName || null)
            .input('contactNo', sql.NVarChar, contactNo || null)
            .input('budget', sql.NVarChar, budget || null)
            .input('budgetStatus', sql.NVarChar, budgetStatus || null)
            .input('startDate', sql.Date, startDate || null)
            .input('endDate', sql.Date, endDate || null)
            .input('pincode', sql.NVarChar, pincode || null)
            .input('sitepoc', sql.NVarChar, sitepoc || null)
            .input('sitepocnumber', sql.NVarChar, sitepocnumber || null)
            .input('invoiceNo', sql.NVarChar, invoiceNo || null)
            .input('invoiceDate', sql.Date, invoiceDate || null)
            .input('invoiceAmount', sql.Decimal(18,2), invoiceAmount || null)
            .input('poNumber', sql.NVarChar, poNumber || null)
            .input('supportingDocuments', sql.NVarChar, documentsJson)
            .input('id', sql.Int, id)
            .query(`
                UPDATE projects
                SET
                    clientId = COALESCE(@clientId, clientId),
                    quotationNo = COALESCE(@quotationNo, quotationNo),
                    executorName = COALESCE(@executorName, executorName),
                    status = COALESCE(@status, status),
                    workDetails = COALESCE(@workDetails, workDetails),
                    workAddress = COALESCE(@workAddress, workAddress),
                    vendorCode = COALESCE(@vendorCode, vendorCode),
                    vendorName = COALESCE(@vendorName, vendorName),
                    contactNo = COALESCE(@contactNo, contactNo),
                    budget = COALESCE(@budget, budget),
                    budgetStatus = COALESCE(@budgetStatus, budgetStatus),
                    startDate = COALESCE(@startDate, startDate),
                    endDate = COALESCE(@endDate, endDate),
                    pincode = COALESCE(@pincode, pincode),
                    sitepoc = COALESCE(@sitepoc, sitepoc),
                    sitepocnumber = COALESCE(@sitepocnumber, sitepocnumber),
                    invoiceNo = COALESCE(@invoiceNo, invoiceNo),
                    invoiceDate = COALESCE(@invoiceDate, invoiceDate),
                    invoiceAmount = COALESCE(@invoiceAmount, invoiceAmount),
                    poNumber = COALESCE(@poNumber, poNumber),
                    supportingDocuments = COALESCE(@supportingDocuments, supportingDocuments)
                WHERE id = @id
            `);

        if (result.rowsAffected[0] === 0) {
            await saveLog(req, "UPDATE_PROJECT", "Project", {
                id,
                found: false
            });
            return res.status(404).json({ message: "Project not found" });
        }

        const updatedProject = await pool.request()
            .input('id', sql.Int, id)
            .query("SELECT * FROM projects WHERE id = @id");

        if (updatedProject.recordset.length === 0) {
            await saveLog(req, "UPDATE_PROJECT", "Project", {
                id,
                found: false
            });
            return res.status(404).json({ message: "Project not found" });
        }

        const updatedProjectData = updatedProject.recordset[0];

        await saveLog(req, "UPDATE_PROJECT", "Project", {
            id, projectID: updatedProjectData.projectID, clientId, executorName, status, budget,
            sitepoc, sitepocnumber, invoiceNo, invoiceDate, invoiceAmount, poNumber, 
            documentCount: allDocuments.length, found: true
        });

        const createdByName = getCreatedByName(updatedProjectData.createdBy || 'unknown@pragyavani.com');
        const reportingManagerEmail = await getReportingManagerEmail(updatedProjectData.createdBy || 'unknown@pragyavani.com', pool);
        const to = reportingManagerEmail || (updatedProjectData.createdBy || 'unknown@pragyavani.com');
        const cc = reportingManagerEmail ? [updatedProjectData.createdBy || 'unknown@pragyavani.com'] : [];
        const subject = `Project Updated: ${updatedProjectData.projectID}`;
        const description = `
            Project ID: ${updatedProjectData.projectID}
            Client ID: ${clientId || "N/A"}
            Quotation No: ${quotationNo || "N/A"}
            Executor Name: ${executorName || "N/A"}
            Status: ${status || "N/A"}
            Work Details: ${workDetails || "N/A"}
            Work Address: ${workAddress || "N/A"}
            Vendor Code: ${vendorCode || "N/A"}
            Vendor Name: ${vendorName || "N/A"}
            Contact No: ${contactNo || "N/A"}
            Budget: ${budget || "N/A"}
            Budget Status: ${budgetStatus || "N/A"}
            Start Date: ${startDate || "N/A"}
            End Date: ${endDate || "N/A"}
            Pincode: ${pincode || "N/A"}
            Site POC: ${sitepoc || "N/A"}
            Site POC Number: ${sitepocnumber || "N/A"}
            Invoice Number: ${invoiceNo || "N/A"}
            Invoice Date: ${invoiceDate || "N/A"}
            Invoice Amount: ${invoiceAmount || "N/A"}
            PO Number: ${poNumber || "N/A"}
            Supporting Documents: ${allDocuments.length} file(s)
            Updated By: ${createdByName || "N/A"}
        `;

        await sendEmailNotification(to, cc, subject, description);

        res.status(200).json({
            message: "Project updated successfully!",
            data: { 
                id, 
                ...req.body,
                supportingDocuments: allDocuments
            }
        });
    } catch (error) {
        await saveLog(req, "UPDATE_PROJECT_FAILED", "Project", {
            id: req.body.id, clientId: req.body.clientId, executorName: req.body.executorName,
            status: req.body.status, budget: req.body.budget, sitepoc: req.body.sitepoc,
            sitepocnumber: req.body.sitepocnumber, invoiceNo: req.body.invoiceNo,
            invoiceDate: req.body.invoiceDate, invoiceAmount: req.body.invoiceAmount,
            poNumber: req.body.poNumber, error: error.message
        });
        console.error("Error updating project:", error.stack);
        res.status(500).json({ message: "Failed to update project", error: error.stack });
    }
});

// Delete project
router.post("/:id/delete", async (req, res) => {
    try {
        const pool = await poolPromise;
        if (!pool) throw new Error("Database connection pool is not initialized");

        const projectResult = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query("SELECT * FROM projects WHERE id = @id");

        if (projectResult.recordset.length === 0) {
            await saveLog(req, "DELETE_PROJECT", "Project", {
                id: req.params.id,
                found: false
            });
            return res.status(404).json({ message: "Project not found" });
        }

        const projectData = projectResult.recordset[0];

        // Delete associated documents if they exist
        if (projectData.supportingDocuments) {
            try {
                const documents = JSON.parse(projectData.supportingDocuments);
                for (const docPath of documents) {
                    const fullPath = path.join(__dirname, '..', docPath);
                    if (fs.existsSync(fullPath)) {
                        fs.unlinkSync(fullPath);
                    }
                }
            } catch (e) {
                console.error("Error deleting project documents:", e);
            }
        }

        const result = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query("DELETE FROM projects WHERE id = @id");

        if (result.rowsAffected[0] === 0) {
            await saveLog(req, "DELETE_PROJECT", "Project", {
                id: req.params.id,
                found: false
            });
            return res.status(404).json({ message: "Project not found" });
        }

        await saveLog(req, "DELETE_PROJECT", "Project", {
            id: req.params.id, projectID: projectData.projectID, clientId: projectData.clientId,
            sitepoc: projectData.sitepoc, sitepocnumber: projectData.sitepocnumber,
            invoiceNo: projectData.invoiceNo, invoiceDate: projectData.invoiceDate,
            invoiceAmount: projectData.invoiceAmount, poNumber: projectData.poNumber, found: true
        });

        const createdByName = getCreatedByName(projectData.createdBy || 'unknown@pragyavani.com');
        const reportingManagerEmail = await getReportingManagerEmail(projectData.createdBy || 'unknown@pragyavani.com', pool);
        const to = reportingManagerEmail || (projectData.createdBy || 'unknown@pragyavani.com');
        const cc = reportingManagerEmail ? [projectData.createdBy || 'unknown@pragyavani.com'] : [];
        const subject = `Project Deleted: ${projectData.projectID}`;
        const description = `
            Project ID: ${projectData.projectID}
            Client ID: ${projectData.clientId || "N/A"}
            Quotation No: ${projectData.quotationNo || "N/A"}
            Executor Name: ${projectData.executorName || "N/A"}
            Status: Deleted
            Work Details: ${projectData.workDetails || "N/A"}
            Work Address: ${projectData.workAddress || "N/A"}
            Vendor Code: ${projectData.vendorCode || "N/A"}
            Vendor Name: ${projectData.vendorName || "N/A"}
            Contact No: ${projectData.contactNo || "N/A"}
            Budget: ${projectData.budget || "N/A"}
            Budget Status: ${projectData.budgetStatus || "N/A"}
            Start Date: ${projectData.startDate || "N/A"}
            End Date: ${projectData.endDate || "N/A"}
            Pincode: ${projectData.pincode || "N/A"}
            Site POC: ${projectData.sitepoc || "N/A"}
            Site POC Number: ${projectData.sitepocnumber || "N/A"}
            Invoice Number: ${projectData.invoiceNo || "N/A"}
            Invoice Date: ${projectData.invoiceDate || "N/A"}
            Invoice Amount: ${projectData.invoiceAmount || "N/A"}
            PO Number: ${projectData.poNumber || "N/A"}
            Deleted By: ${createdByName || "N/A"}
        `;

        await sendEmailNotification(to, cc, subject, description);

        res.status(200).json({ message: "Project deleted successfully!" });
    } catch (error) {
        await saveLog(req, "DELETE_PROJECT_FAILED", "Project", {
            id: req.params.id,
            error: error.message
        });
        console.error("Error deleting project:", error.stack);
        res.status(500).json({ message: "Failed to delete project", error: error.stack });
    }
});

module.exports = router;