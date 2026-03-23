require("dotenv").config();

const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER || "ops.pragyavani@gmail.com",
    pass: process.env.EMAIL_PASS || "htmq dhkt zmvl hqap",
  },
});

module.exports = transporter;