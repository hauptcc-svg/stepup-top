import { Router, type IRouter } from "express";
import healthRouter from "./health";
import webhookRouter from "./webhook";
import ordersRouter from "./orders";
import accountRouter from "./account";
import configRouter from "./config";
import telegramRouter from "./telegram";

const router: IRouter = Router();

router.use(healthRouter);
router.use(webhookRouter);
router.use(ordersRouter);
router.use(accountRouter);
router.use(configRouter);
router.use(telegramRouter);

export default router;
