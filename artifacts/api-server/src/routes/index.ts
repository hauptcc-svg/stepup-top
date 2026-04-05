import { Router, type IRouter } from "express";
import healthRouter from "./health";
import webhookRouter from "./webhook";
import ordersRouter from "./orders";
import accountRouter from "./account";
import configRouter from "./config";

const router: IRouter = Router();

router.use(healthRouter);
router.use(webhookRouter);
router.use(ordersRouter);
router.use(accountRouter);
router.use(configRouter);

export default router;
