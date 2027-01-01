#ifndef LDS_UNISTD_H
#define LDS_UNISTD_H
#include <stddef.h>
#include <sys/types.h>
int access(const char *p, int mode);
int unlink(const char *p);
int isatty(int fd);
unsigned sleep(unsigned s);
int usleep(unsigned us);
#define R_OK 4
#define W_OK 2
#define F_OK 0
#endif
