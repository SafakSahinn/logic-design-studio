#ifndef LDS_ASSERT_H
#define LDS_ASSERT_H
void lds_assert_fail(const char *e, const char *f, int l) __attribute__((noreturn));
#define assert(e) ((e) ? (void)0 : lds_assert_fail(#e, __FILE__, __LINE__))
#endif
