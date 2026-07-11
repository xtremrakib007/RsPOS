package com.rspos.pos

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.paging.Pager
import androidx.paging.PagingConfig
import androidx.paging.cachedIn
import com.rspos.sync.data.local.dao.SaleDao
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/**
 * Step 18: Pagination + Lazy Loading.
 * Uses Paging3 directly against the Room DAO's PagingSource so the sales
 * history screen only ever holds a small window of rows in memory, no matter
 * how many thousands of sales a company has accumulated.
 */
@HiltViewModel
class SalesHistoryViewModel @Inject constructor(
    saleDao: SaleDao,
    companyId: String // supplied via SavedStateHandle/session in the real app wiring
) : ViewModel() {

    val pagedSales = Pager(
        config = PagingConfig(pageSize = 30, prefetchDistance = 10, enablePlaceholders = false),
        pagingSourceFactory = { saleDao.pagingSource(companyId) }
    ).flow.cachedIn(viewModelScope)
}
