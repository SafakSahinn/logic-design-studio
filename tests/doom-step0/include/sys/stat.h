#ifndef LDS_SYS_STAT_H
#define LDS_SYS_STAT_H
#include <sys/types.h>
struct stat { off_t st_size; mode_t st_mode; };
int stat(const char *p, struct stat *s);
int mkdir(const char *p, mode_t m);
#define S_ISDIR(m) (((m) & 0170000) == 0040000)
#endif
