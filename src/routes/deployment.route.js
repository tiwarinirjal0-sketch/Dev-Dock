import { Router } from "express";
import { deleteDeployment, getDeployment, listDeployments, ProjectController } from "../controllers/deployment.controller.js";
import multer from "multer";
import { requireAuth } from "../middleware/deployment.auth.js";
import { UploadError } from "../error/App.error.js";
import { UPLOAD_DIR } from "../config/config.js";

const router = Router();

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 20, fieldSize: 512 * 1024, parts: 30 },
  fileFilter: (req, file, cb) =>
    file.originalname.toLowerCase().endsWith(".zip")
      ? cb(null, true)
      : cb(new UploadError("Only ZIP archives are accepted for deployment")),
});

router.use(requireAuth);

const uploadBothFields = upload.fields([
  { name: "project", maxCount: 1 },
  { name: "file", maxCount: 1 },
]);

router.post("/", uploadBothFields, ProjectController);
router.get('/:id', getDeployment);
router.get("/", listDeployments);
router.delete("/:id", deleteDeployment);

export default router