import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";

interface HttpResponse {
  status(code: number): HttpResponse;
  json(body: object): void;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<HttpResponse>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // Never return arbitrary exception messages, rejected values, or stack traces.
    response.status(status).json({
      error: {
        code:
          status === 400
            ? "INVALID_REQUEST"
            : status === 404
              ? "NOT_FOUND"
              : status >= 500
                ? "INTERNAL_ERROR"
                : "HTTP_ERROR",
        message:
          status === 400
            ? "Request validation failed"
            : status === 404
              ? "Resource not found"
              : status >= 500
                ? "An unexpected error occurred"
                : "Request rejected",
      },
    });
  }
}
