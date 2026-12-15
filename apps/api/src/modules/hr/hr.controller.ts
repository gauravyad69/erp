import { Body, Controller, Get, Param, Patch, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { HrService } from "./hr.service.js";
import { CreateEmployeeDto, CreatePayrollRunDto, PostPayrollRunDto, UpdateEmployeeDto } from "./dto.js";
import { CurrentPrincipal, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

@ApiTags("hr")
@Controller("hr")
export class HrController {
  constructor(private readonly hr: HrService) {}

  @Post("employees")
  @RequirePermission(PERMISSIONS.hrEmployeeManage)
  @ApiOperation({ summary: "Create employee" })
  createEmployee(@CurrentPrincipal() principal: Principal, @Body() dto: CreateEmployeeDto) {
    return this.hr.createEmployee(principal, dto);
  }

  @Get("employees")
  @RequirePermission(PERMISSIONS.hrEmployeeRead)
  @ApiOperation({ summary: "List employees (ABAC: own record only unless hr/admin/owner)" })
  listEmployees(@CurrentPrincipal() principal: Principal) {
    return this.hr.listEmployees(principal);
  }

  @Get("employees/:id")
  @RequirePermission(PERMISSIONS.hrEmployeeRead)
  @ApiOperation({ summary: "Get employee (404 when not visible to caller)" })
  getEmployee(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.hr.getEmployee(principal, id);
  }

  @Patch("employees/:id")
  @RequirePermission(PERMISSIONS.hrEmployeeManage)
  @ApiOperation({ summary: "Update employee" })
  updateEmployee(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.hr.updateEmployee(principal, id, dto);
  }

  @Post("employees/:id/terminate")
  @RequirePermission(PERMISSIONS.hrEmployeeManage)
  @ApiOperation({ summary: "Terminate employee" })
  terminateEmployee(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.hr.terminateEmployee(principal, id);
  }

  @Post("payroll-runs")
  @RequirePermission(PERMISSIONS.hrPayrollPrepare)
  @ApiOperation({ summary: "Prepare a payroll run (inputs only, no GL posting in v1)" })
  createPayrollRun(@CurrentPrincipal() principal: Principal, @Body() dto: CreatePayrollRunDto) {
    return this.hr.createPayrollRun(principal, dto);
  }

  @Get("payroll-runs")
  @RequirePermission(PERMISSIONS.hrPayrollPrepare)
  @ApiOperation({ summary: "List payroll runs" })
  listPayrollRuns(@CurrentPrincipal() principal: Principal) {
    return this.hr.listPayrollRuns(principal);
  }

  @Post("payroll-runs/:id/post")
  @RequirePermission(PERMISSIONS.hrPayrollPrepare)
  @ApiOperation({ summary: "Post a prepared payroll run to the GL (5200 / 2100 / 1010)" })
  postPayrollRun(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: PostPayrollRunDto,
  ) {
    return this.hr.postPayrollRun(principal, id, dto.postingDate);
  }

  @Get("employees/:id/payslips")
  @RequirePermission(PERMISSIONS.hrEmployeeRead)
  @ApiOperation({ summary: "Payslip history for one employee (ABAC-scoped)" })
  payslips(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.hr.payslipsForEmployee(principal, id);
  }

  @Get("payroll-runs/:id")
  @RequirePermission(PERMISSIONS.hrPayrollPrepare)
  @ApiOperation({ summary: "Get payroll run with lines" })
  getPayrollRun(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.hr.getPayrollRun(principal, id);
  }
}
