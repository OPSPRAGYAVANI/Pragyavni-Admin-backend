const express = require("express");
const router = express.Router();
const multer = require("multer");
const sql = require("mssql");
const path = require("path");
const poolPromise = require("../models/ProjectExecution");

// Multer storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "Uploads/project_execution");
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.fieldname}${path.extname(file.originalname)}`);
  },
});
const upload = multer({ storage });

// Save form state
router.post("/save-form-state", async (req, res) => {
  console.log('Request received: /save-form-state');
  console.log('Body:', req.body);
  try {
    const { projectId, formState } = req.body;
    const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
    console.log('Project ID:', projectId, 'Created By:', createdBy);

    if (!projectId || !formState) {
      return res.status(400).json({ message: "Project ID and form state are required" });
    }

    const pool = await poolPromise;
    const projectCheck = await pool
      .request()
      .input("projectId", sql.NVarChar, projectId)
      .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
    if (projectCheck.recordset.length === 0) {
      console.log('Project not found, creating new');
      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("createdBy", sql.NVarChar, createdBy)
        .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
    }

    await pool
      .request()
      .input("projectId", sql.NVarChar, projectId)
      .input("formState", sql.NVarChar(sql.MAX), JSON.stringify(formState))
      .query("UPDATE project_execution SET formState = @formState WHERE projectId = @projectId");

    res.status(200).json({ message: "Form state saved successfully" });
  } catch (error) {
    console.error("Save Form State Error:", error.stack);
    res.status(500).json({ message: "Failed to save form state", error: error.message });
  }
});

// Get form state
router.get("/get-form-state", async (req, res) => {
  console.log('Request received: /get-form-state');
  try {
    const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
    console.log('Created By:', createdBy);

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("createdBy", sql.NVarChar, createdBy)
      .query("SELECT projectId, formState FROM project_execution WHERE createdBy = @createdBy AND status != 'CLOSED'");
    
    if (result.recordset.length > 0) {
      const { projectId, formState } = result.recordset[0];
      res.status(200).json({ projectId, formState: formState ? JSON.parse(formState) : null });
    } else {
      res.status(200).json({ projectId: null, formState: null });
    }
  } catch (error) {
    console.error("Get Form State Error:", error.stack);
    res.status(500).json({ message: "Failed to fetch form state", error: error.message });
  }
});

// Submit Site Pics
router.post(
  "/submit-site-pics",
  upload.array("sitePics", 15),
  async (req, res) => {
    console.log('Request received: /submit-site-pics');
    console.log('Body:', req.body);
    console.log('Files:', req.files ? req.files.map(f => ({ fieldname: f.fieldname, filename: f.filename })) : 'No files');
    try {
      const { projectId } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Project ID:', projectId, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (!req.files || req.files.length < 5) {
        return res.status(400).json({ message: "At least 5 site pics are required" });
      }

      const filePaths = req.files.map((file) => `/Uploads/project_execution/${file.filename}`);
      const sitePicsJson = JSON.stringify(filePaths);

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("sitePics", sql.NVarChar(sql.MAX), sitePicsJson)
        .query("UPDATE project_execution SET sitePics = @sitePics WHERE projectId = @projectId");

      res.status(200).json({ message: "Site pics submitted successfully" });
    } catch (error) {
      console.error("Submit Site Pics Error:", error.stack);
      res.status(500).json({ message: "Failed to submit site pics", error: error.message });
    }
  }
);

// Submit Work Status
router.post(
  "/submit-work-status",
  upload.none(),
  async (req, res) => {
    console.log('Request received: /submit-work-status');
    console.log('Raw body:', req.body);
    try {
      const { projectId, workStatus } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Parsed - Project ID:', projectId, 'Work Status:', workStatus, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (workStatus === undefined || workStatus === '' || Number(workStatus) < 0 || Number(workStatus) > 100) {
        return res.status(400).json({ message: "Valid work status (0-100) is required" });
      }

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("workStatus", sql.Int, Number(workStatus))
        .query("UPDATE project_execution SET workStatus = @workStatus WHERE projectId = @projectId");

      res.status(200).json({ message: "Work status submitted successfully" });
    } catch (error) {
      console.error("Submit Work Status Error:", error.stack);
      res.status(500).json({ message: "Failed to submit work status", error: error.message });
    }
  }
);

// Submit Daily Work
router.post(
  "/submit-daily-work",
  upload.none(),
  async (req, res) => {
    console.log('Request received: /submit-daily-work');
    console.log('Raw body:', req.body);
    try {
      const { projectId, dailyWork } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Parsed - Project ID:', projectId, 'Daily Work:', dailyWork, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (!dailyWork || !dailyWork.trim()) {
        return res.status(400).json({ message: "Daily work description is required" });
      }

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("dailyWork", sql.NVarChar, dailyWork)
        .query("UPDATE project_execution SET dailyWork = @dailyWork WHERE projectId = @projectId");

      res.status(200).json({ message: "Daily work submitted successfully" });
    } catch (error) {
      console.error("Submit Daily Work Error:", error.stack);
      res.status(500).json({ message: "Failed to submit daily work", error: error.message });
    }
  }
);

// Submit Layout File
router.post(
  "/submit-layout",
  upload.single("layoutFile"),
  async (req, res) => {
    console.log('Request received: /submit-layout');
    console.log('Body:', req.body);
    console.log('File:', req.file ? { fieldname: req.file.fieldname, filename: req.file.filename } : 'No file');
    try {
      const { projectId } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Project ID:', projectId, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (!req.file) {
        return res.status(400).json({ message: "Layout file is required" });
      }

      const filePath = `/Uploads/project_execution/${req.file.filename}`;

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("layoutFile", sql.NVarChar, filePath)
        .query("UPDATE project_execution SET layoutFile = @layoutFile WHERE projectId = @projectId");

      res.status(200).json({ message: "Layout file submitted successfully" });
    } catch (error) {
      console.error("Submit Layout Error:", error.stack);
      res.status(500).json({ message: "Failed to submit layout file", error: error.message });
    }
  }
);

// Submit Progress Pics
router.post(
  "/submit-progress-pics",
  upload.array("progressPics", 20),
  async (req, res) => {
    console.log('Request received: /submit-progress-pics');
    console.log('Body:', req.body);
    console.log('Files:', req.files ? req.files.map(f => ({ fieldname: f.fieldname, filename: f.filename })) : 'No files');
    try {
      const { projectId } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Project ID:', projectId, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (!req.files || req.files.length < 10) {
        return res.status(400).json({ message: "At least 10 progress pics are required" });
      }

      const filePaths = req.files.map((file) => `/Uploads/project_execution/${file.filename}`);
      const progressPicsJson = JSON.stringify(filePaths);

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("progressPics", sql.NVarChar(sql.MAX), progressPicsJson)
        .query("UPDATE project_execution SET progressPics = @progressPics WHERE projectId = @projectId");

      res.status(200).json({ message: "Progress pics submitted successfully" });
    } catch (error) {
      console.error("Submit Progress Pics Error:", error.stack);
      res.status(500).json({ message: "Failed to submit progress pics", error: error.message });
    }
  }
);

// Submit Delivery Challan
router.post(
  "/submit-delivery-challan",
  upload.single("deliveryChallan"),
  async (req, res) => {
    console.log('Request received: /submit-delivery-challan');
    console.log('Body:', req.body);
    console.log('File:', req.file ? { fieldname: req.file.fieldname, filename: req.file.filename } : 'No file');
    try {
      const { projectId } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Project ID:', projectId, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (!req.file) {
        return res.status(400).json({ message: "Delivery challan is required" });
      }

      const filePath = `/Uploads/project_execution/${req.file.filename}`;

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("deliveryChallan", sql.NVarChar, filePath)
        .query("UPDATE project_execution SET deliveryChallan = @deliveryChallan WHERE projectId = @projectId");

      res.status(200).json({ message: "Delivery challan submitted successfully" });
    } catch (error) {
      console.error("Submit Delivery Challan Error:", error.stack);
      res.status(500).json({ message: "Failed to submit delivery challan", error: error.message });
    }
  }
);

// Submit Completion Pics
router.post(
  "/submit-completion-pics",
  upload.array("completionPics", 20),
  async (req, res) => {
    console.log('Request received: /submit-completion-pics');
    console.log('Body:', req.body);
    console.log('Files:', req.files ? req.files.map(f => ({ fieldname: f.fieldname, filename: f.filename })) : 'No files');
    try {
      const { projectId } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Project ID:', projectId, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (!req.files || req.files.length < 10) {
        return res.status(400).json({ message: "At least 10 completion pics are required" });
      }

      const filePaths = req.files.map((file) => `/Uploads/project_execution/${file.filename}`);
      const completionPicsJson = JSON.stringify(filePaths);

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("completionPics", sql.NVarChar(sql.MAX), completionPicsJson)
        .query("UPDATE project_execution SET completionPics = @completionPics WHERE projectId = @projectId");

      res.status(200).json({ message: "Completion pics submitted successfully" });
    } catch (error) {
      console.error("Submit Completion Pics Error:", error.stack);
      res.status(500).json({ message: "Failed to submit completion pics", error: error.message });
    }
  }
);

// Submit WCC
router.post(
  "/submit-wcc",
  upload.single("wcc"),
  async (req, res) => {
    console.log('Request received: /submit-wcc');
    console.log('Body:', req.body);
    console.log('File:', req.file ? { fieldname: req.file.fieldname, filename: req.file.filename } : 'No file');
    try {
      const { projectId } = req.body;
      const createdBy = req.headers["user-email"] || "unknown@pragyavani.com";
      console.log('Project ID:', projectId, 'Created By:', createdBy);

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      if (!req.file) {
        return res.status(400).json({ message: "WCC file is required" });
      }

      const filePath = `/Uploads/project_execution/${req.file.filename}`;

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT 1 FROM project_execution WHERE projectId = @projectId");
      if (projectCheck.recordset.length === 0) {
        console.log('Project not found, creating new');
        await pool
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("createdBy", sql.NVarChar, createdBy)
          .query("INSERT INTO project_execution (projectId, createdBy) VALUES (@projectId, @createdBy)");
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("wcc", sql.NVarChar, filePath)
        .query("UPDATE project_execution SET wcc = @wcc WHERE projectId = @projectId");

      res.status(200).json({ message: "WCC submitted successfully" });
    } catch (error) {
      console.error("Submit WCC Error:", error.stack);
      res.status(500).json({ message: "Failed to submit WCC", error: error.message });
    }
  }
);

// Close Project
router.post(
  "/close-project",
  async (req, res) => {
    console.log('Request received: /close-project');
    console.log('Body:', req.body);
    try {
      const { projectId } = req.body;

      if (!projectId) {
        return res.status(400).json({ message: "Project ID is required" });
      }

      const pool = await poolPromise;
      const projectCheck = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("SELECT * FROM project_execution WHERE projectId = @projectId");

      if (projectCheck.recordset.length === 0) {
        return res.status(404).json({ message: "Project not found" });
      }

      const project = projectCheck.recordset[0];
      if (
        !project.sitePics ||
        !project.layoutFile ||
        !project.progressPics ||
        !project.deliveryChallan ||
        !project.completionPics ||
        !project.wcc ||
        project.workStatus === null ||
        !project.dailyWork
      ) {
        return res.status(400).json({ message: "All required fields must be submitted before closing the project" });
      }

      await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .query("UPDATE project_execution SET status = 'CLOSED' WHERE projectId = @projectId");

      res.status(200).json({ message: "Project closed successfully" });
    } catch (error) {
      console.error("Close Project Error:", error.stack);
      res.status(500).json({ message: "Failed to close project", error: error.message });
    }
  }
);

// Get all projects
router.get("/get-all-projects", async (req, res) => {
  console.log('Request received: /get-all-projects at', new Date().toISOString());
  res.setHeader('Content-Type', 'application/json'); // Ensure JSON response
  try {
    // Verify database connection
    const pool = await poolPromise.catch(err => {
      throw new Error(`Database connection failed: ${err.message}`);
    });

    // Execute query
    const result = await pool.request().query(`
      SELECT id, projectId, sitePics, layoutFile, progressPics, deliveryChallan, completionPics, wcc, workStatus, dailyWork, createdBy, createdAt, status, lastUpdated
      FROM project_execution
    `).catch(err => {
      throw new Error(`Query execution failed: ${err.message}`);
    });

    // Process results
    const projects = result.recordset.map(project => {
      try {
        return {
          ...project,
          formState: project.formState ? JSON.parse(project.formState) : null,
          sitePics: project.sitePics ? JSON.parse(project.sitePics) : null,
          progressPics: project.progressPics ? JSON.parse(project.progressPics) : null,
          completionPics: project.completionPics ? JSON.parse(project.completionPics) : null,
        };
      } catch (parseError) {
        console.error(`Error parsing JSON for projectId ${project.projectId}:`, {
          message: parseError.message,
          field: ['formState', 'sitePics', 'progressPics', 'completionPics'].find(f => project[f] && !isValidJson(project[f])),
          timestamp: new Date().toISOString(),
        });
        return {
          ...project,
          formState: null,
          sitePics: null,
          progressPics: null,
          completionPics: null,
          parseError: `Invalid JSON in project ${project.projectId}`,
        };
      }
    });

    res.status(200).json({ projects });
  } catch (error) {
    console.error("Get All Projects Error:", {
      message: error.message,
      stack: error.stack,
      timestamp: new Date().toISOString(),
      requestUrl: req.originalUrl,
    });
    res.status(500).json({
      message: "Failed to fetch all projects",
      error: error.message,
      projects: [],
    });
  }
});

// Helper function to check JSON validity
function isValidJson(str) {
  try {
    JSON.parse(str);
    return true;
  } catch {
    return false;
  }
}


module.exports = router;