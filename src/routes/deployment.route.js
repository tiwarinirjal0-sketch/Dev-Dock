import { Router } from "express";
import {deleteDeployment, getDeployment, listDeployments, ProjectController} from "./../controllers/deployment.controller.js"
import multer from "multer";
import path from "node:path"
import os from "node:os"
import { requireAuth } from "../middleware/deployment.auth.js";

const router = Router()

const upload = multer({
  dest: process.env.UPLOAD_DIR || "uploads/",
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) =>
    file.originalname.toLowerCase().endsWith(".zip") ? cb(null, true) : cb(new Error("Only .zip allowed")),
});

router.use(requireAuth);          // put above all deployment routes



  router.post("/",upload.single("project"),ProjectController)
  router.get('/:id', getDeployment)
  router.get("/", listDeployments);
  router.delete("/:id", deleteDeployment);

export default router