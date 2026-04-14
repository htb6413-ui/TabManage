class TabManager {
  constructor() {
    this.tabs = [];
    this.groups = {};
    this.bookmarks = [];
    this.bookmarkTree = [];
    this.toRead = [];
    this.workspaces = [];
    this.bookmarkUrls = new Map();
    this.toReadUrls = new Set();
    this.urlCache = new Map();
    this.selectedTabIds = new Set();
    this.collapsedGroups = new Set();
    this.collapsedToReadGroups = new Set();
    this.expandedFolders = new Set(['1']); // 默认展开书签栏
    
    // Omnibar state
    this.omnibarSelectedIndex = -1;
    this.omnibarResults = [];

    this.init();
  }

  async init() {
    await this.loadData();
    await this.fetchTabs();
    this.setupEventListeners();
    this.render();
    this.renderInsightsAndCleanup();
    
    const panelState = await chrome.storage.local.get('panelOpen');
    if (panelState.panelOpen) {
      this.togglePanel(true);
    }
  }

  async loadData() {
    const result = await chrome.storage.sync.get(['toRead', 'collapsedGroups', 'collapsedToReadGroups', 'workspaces']);
    this.toRead = result.toRead || [];
    this.toReadUrls = new Set(this.toRead.map(t => t.url));
    this.workspaces = result.workspaces || [];
    
    if (result.collapsedGroups) {
      this.collapsedGroups = new Set(result.collapsedGroups);
    }
    if (result.collapsedToReadGroups) {
      this.collapsedToReadGroups = new Set(result.collapsedToReadGroups);
    }

    await this.fetchBookmarks();
  }

  async fetchBookmarks() {
    this.bookmarkUrls.clear();
    this.bookmarks = [];
    
    const tree = await chrome.bookmarks.getTree();
    this.bookmarkTree = tree[0].children || []; // 获取根节点下的主要文件夹（书签栏、其他书签、移动设备书签）
    
    const processBookmarkNode = (node) => {
      if (node.url && node.url.startsWith('http')) {
        this.bookmarks.push({
          id: node.id,
          title: node.title || node.url,
          url: node.url
        });
        this.bookmarkUrls.set(node.url, node.id);
      }
      if (node.children) {
        node.children.forEach(processBookmarkNode);
      }
    };

    this.bookmarkTree.forEach(processBookmarkNode);
  }

  async saveData() {
    await chrome.storage.sync.set({
      toRead: this.toRead,
      collapsedGroups: Array.from(this.collapsedGroups),
      collapsedToReadGroups: Array.from(this.collapsedToReadGroups),
      workspaces: this.workspaces
    });
    this.updateToReadBadge();
  }

  async fetchTabs() {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const currentUrl = chrome.runtime.getURL('dashboard.html');
    // 过滤掉当前 dashboard 页面，但保留所有其他页面（包括 chrome://newtab/ 和 edge://newtab/ 等空白页）
    this.tabs = tabs.filter(tab => tab.url !== currentUrl);
    this.selectedTabIds.clear();
    this.groupTabs();
  }

  groupTabs() {
    this.groups = {};
    this.tabs.forEach(tab => {
      const rootDomain = this.getRootDomain(tab.url);
      if (!this.groups[rootDomain]) {
        this.groups[rootDomain] = [];
      }
      this.groups[rootDomain].push(tab);
    });
  }

  getRootDomain(url) {
    if (this.urlCache.has(url)) {
      return this.urlCache.get(url).domain;
    }
    let domain = '其他';
    try {
      const urlObj = new URL(url);
      const hostname = urlObj.hostname;
      const parts = hostname.split('.');
      if (parts.length > 2) {
        const last = parts[parts.length - 1];
        const secondLast = parts[parts.length - 2];
        if (['com', 'org', 'net', 'edu', 'gov', 'co'].includes(secondLast)) {
          domain = parts.slice(-3).join('.');
        } else {
          domain = parts.slice(-2).join('.');
        }
      } else {
        domain = hostname;
      }
    } catch {
      domain = '其他';
    }
    this.urlCache.set(url, { domain });
    return domain;
  }

  getFavicon(url) {
    if (this.urlCache.has(url) && this.urlCache.get(url).favicon) {
      return this.urlCache.get(url).favicon;
    }
    let favicon = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="%2364748b"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>';
    try {
      const urlObj = new URL(url);
      favicon = `https://www.google.com/s2/favicons?domain=${urlObj.hostname}&sz=64`;
    } catch {}
    const cached = this.urlCache.get(url) || {};
    cached.favicon = favicon;
    this.urlCache.set(url, cached);
    return favicon;
  }

  isFavorite(url) { return this.bookmarkUrls.has(url); }
  isToRead(url) { return this.toReadUrls.has(url); }

  // --- Smart Cleanup ---
  async renderInsightsAndCleanup() {
    // 获取有效的标签页
    const currentTabs = await chrome.tabs.query({ currentWindow: true });
    const currentUrl = chrome.runtime.getURL('dashboard.html');
    const validTabs = currentTabs.filter(tab => tab.url !== currentUrl);
    
    // Smart Cleanup
    const cleanupSection = document.getElementById('cleanupSection');
    let cleanupHtml = '';
    
    // Check duplicates
    const urlCount = {};
    const duplicateTabsMap = {}; // url -> [tabs]
    
    validTabs.forEach(t => {
      if (!duplicateTabsMap[t.url]) duplicateTabsMap[t.url] = [];
      duplicateTabsMap[t.url].push(t);
      urlCount[t.url] = (urlCount[t.url] || 0) + 1;
    });

    const duplicateUrls = Object.keys(urlCount).filter(url => urlCount[url] > 1);

    if (duplicateUrls.length > 0) {
      let duplicateTabsCount = 0;
      let detailsHtml = '<ul style="margin-top: 8px; padding-left: 20px; font-size: 12px; color: var(--text-muted);">';
      
      duplicateUrls.forEach(url => {
        const count = urlCount[url];
        duplicateTabsCount += count - 1;
        const firstTabTitle = duplicateTabsMap[url][0].title || url;
        detailsHtml += `<li><strong>${count} 个</strong> - ${this.escapeHtml(firstTabTitle)}</li>`;
      });
      detailsHtml += '</ul>';
      
      cleanupHtml += `
        <div class="cleanup-card danger">
          <div class="cleanup-info">
            <h4>重复网页</h4>
            <p>发现 ${duplicateTabsCount} 个多余的重复标签页，建议一键清理重复项以释放内存。</p>
            ${detailsHtml}
          </div>
          <button class="btn danger-btn" id="btnCleanupDuplicates">一键清理</button>
        </div>
      `;
    }

    if (validTabs.length > 20) {
      cleanupHtml += `
        <div class="cleanup-card">
          <div class="cleanup-info">
            <h4>标签页过多</h4>
            <p>你当前打开了 ${validTabs.length} 个标签页，建议将它们保存为工作区快照并关闭。</p>
          </div>
          <button class="btn secondary-btn" onclick="document.querySelector('[data-tab=\\'workspaces\\']').click()">查看工作区</button>
        </div>
      `;
    }

    cleanupSection.innerHTML = cleanupHtml;

    const btnCleanupDuplicates = document.getElementById('btnCleanupDuplicates');
    if (btnCleanupDuplicates) {
      btnCleanupDuplicates.addEventListener('click', async () => {
        const tabsToRemove = [];
        const seenUrls = new Set();
        validTabs.forEach(t => {
          if (seenUrls.has(t.url)) {
            tabsToRemove.push(t.id);
          } else {
            seenUrls.add(t.url);
          }
        });
        if (tabsToRemove.length > 0) {
          await chrome.tabs.remove(tabsToRemove);
          await this.fetchTabs();
          this.render();
          this.renderInsightsAndCleanup();
        }
      });
    }
  }

  // --- Workspaces ---
  openWorkspaceDialog() {
    const dialog = document.getElementById('workspaceDialog');
    const selectedCount = this.selectedTabIds.size;
    const tabCount = selectedCount > 0 ? selectedCount : this.tabs.length;
    document.getElementById('wsTabCount').textContent = tabCount;
    document.getElementById('workspaceName').value = '';
    dialog.showModal();
  }

  async saveWorkspace() {
    const nameInput = document.getElementById('workspaceName').value.trim();
    const name = nameInput || `快照 ${new Date().toLocaleString()}`;
    
    let targetTabs = [];
    if (this.selectedTabIds.size > 0) {
      targetTabs = this.tabs.filter(t => this.selectedTabIds.has(t.id));
    } else {
      targetTabs = this.tabs;
    }
    
    const snapshotTabs = targetTabs.map(t => ({
      title: t.title,
      url: t.url,
      favicon: this.getFavicon(t.url)
    }));

    this.workspaces.unshift({
      id: Date.now().toString(),
      name: name,
      createdAt: Date.now(),
      tabs: snapshotTabs
    });

    await this.saveData();
    this.renderWorkspaces();
    document.getElementById('workspaceDialog').close();

    // Close saved tabs
    const tabIdsToClose = targetTabs.map(t => t.id);
    if (tabIdsToClose.length > 0) {
      await chrome.tabs.remove(tabIdsToClose);
      await this.fetchTabs();
      this.render();
      this.renderInsightsAndCleanup();
    }
    
    // Switch to Workspaces tab
    document.querySelector('.nav-item[data-tab="workspaces"]').click();
  }

  async restoreWorkspace(id) {
    const ws = this.workspaces.find(w => w.id === id);
    if (!ws) return;
    
    for (const t of ws.tabs) {
      chrome.tabs.create({ url: t.url, active: false });
    }
  }

  async deleteWorkspace(id) {
    this.workspaces = this.workspaces.filter(w => w.id !== id);
    await this.saveData();
    this.renderWorkspaces();
  }

  renderWorkspaces() {
    const container = document.getElementById('workspacesList');
    if (this.workspaces.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-briefcase"><rect width="20" height="14" x="2" y="7" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>
          <p>暂无工作区快照。点击上方保存按钮，将当前所有网页打包为一个快照吧。</p>
        </div>`;
      return;
    }

    let html = '';
    this.workspaces.forEach(ws => {
      const date = new Date(ws.createdAt).toLocaleString();
      html += `
        <div class="workspace-card">
          <div class="workspace-header">
            <div>
              <div class="workspace-title">${this.escapeHtml(ws.name)}</div>
              <div class="workspace-meta">${date} · ${ws.tabs.length} 个网页</div>
            </div>
          </div>
          <div class="workspace-actions">
            <button class="btn primary-btn ws-action-btn" data-action="restore" data-id="${ws.id}">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg> 一键恢复
            </button>
            <button class="btn danger-btn ws-action-btn" data-action="delete" data-id="${ws.id}">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
            </button>
          </div>
        </div>
      `;
    });
    
    container.innerHTML = html;
    
    const newContainer = container.cloneNode(true);
    container.parentNode.replaceChild(newContainer, container);
    
    newContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.ws-action-btn');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      
      if (action === 'restore') {
        this.restoreWorkspace(id);
      } else if (action === 'delete') {
        this.deleteWorkspace(id);
      }
    });
  }

  // --- Omnibar (Global Search) ---
  handleOmnibarInput() {
    const input = document.getElementById('searchInput');
    const dropdown = document.getElementById('omnibarDropdown');
    const query = input.value.trim().toLowerCase();
    
    this.omnibarSelectedIndex = -1;
    this.omnibarResults = [];

    if (!query) {
      dropdown.style.display = 'none';
      return;
    }

    // Search Tabs
    const matchedTabs = this.tabs.filter(t => 
      (t.title && t.title.toLowerCase().includes(query)) || 
      (t.url && t.url.toLowerCase().includes(query))
    );
    // Search ToRead
    const matchedToRead = this.toRead.filter(t => 
      (t.title && t.title.toLowerCase().includes(query)) || 
      (t.url && t.url.toLowerCase().includes(query))
    );
    // Search Workspaces
    const matchedWorkspaces = this.workspaces.filter(w => 
      w.name.toLowerCase().includes(query)
    );
    // Search Bookmarks
    const matchedBookmarks = this.bookmarks.filter(b => 
      (b.title && b.title.toLowerCase().includes(query)) || 
      (b.url && b.url.toLowerCase().includes(query))
    ).slice(0, 10); // Limit bookmarks

    const renderGroup = (groupId, items, type) => {
      const groupEl = document.getElementById(`omnibar-${groupId}-group`);
      const itemsEl = document.getElementById(`omnibar-${groupId}-items`);
      
      if (items.length === 0) {
        groupEl.style.display = 'none';
        return;
      }

      groupEl.style.display = 'block';
      let html = '';
      items.forEach(item => {
        const index = this.omnibarResults.length;
        this.omnibarResults.push({ type, item });
        
        let title, url, icon;
        if (type === 'workspace') {
          title = item.name;
          url = `${item.tabs.length} 个网页快照`;
          icon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="7" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>`;
        } else {
          title = item.title;
          url = item.url;
          const favicon = type === 'bookmark' ? this.getFavicon(item.url) : (item.favicon || this.getFavicon(item.url));
          icon = `<img src="${favicon}" onerror="this.style.display='none'">`;
        }

        html += `
          <div class="omnibar-item" data-index="${index}">
            <div class="omnibar-item-icon">${icon}</div>
            <div class="omnibar-item-content">
              <div class="omnibar-item-title">${this.escapeHtml(title)}</div>
              <div class="omnibar-item-url">${this.escapeHtml(url)}</div>
            </div>
          </div>
        `;
      });
      itemsEl.innerHTML = html;
    };

    renderGroup('tabs', matchedTabs, 'tab');
    renderGroup('toread', matchedToRead, 'toread');
    renderGroup('workspaces', matchedWorkspaces, 'workspace');
    renderGroup('bookmarks', matchedBookmarks, 'bookmark');

    dropdown.style.display = 'flex';
  }

  handleOmnibarKeydown(e) {
    const dropdown = document.getElementById('omnibarDropdown');
    const input = document.getElementById('searchInput');
    if (dropdown.style.display === 'none') {
      if (e.key === 'Enter' && input.value.trim()) {
        this.search(input.value.trim());
      }
      return;
    }

    const items = document.querySelectorAll('.omnibar-item');
    if (items.length === 0) {
      if (e.key === 'Enter' && input.value.trim()) {
        this.search(input.value.trim());
        dropdown.style.display = 'none';
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.omnibarSelectedIndex = (this.omnibarSelectedIndex + 1) % this.omnibarResults.length;
      this.updateOmnibarSelection(items);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.omnibarSelectedIndex = (this.omnibarSelectedIndex - 1 + this.omnibarResults.length) % this.omnibarResults.length;
      this.updateOmnibarSelection(items);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (this.omnibarSelectedIndex >= 0) {
        this.executeOmnibarAction(this.omnibarResults[this.omnibarSelectedIndex]);
      } else {
        this.search(input.value.trim());
      }
      dropdown.style.display = 'none';
    } else if (e.key === 'Escape') {
      dropdown.style.display = 'none';
    }
  }

  updateOmnibarSelection(items) {
    items.forEach((item, index) => {
      if (index === this.omnibarSelectedIndex) {
        item.classList.add('selected');
        item.scrollIntoView({ block: 'nearest' });
      } else {
        item.classList.remove('selected');
      }
    });
  }

  executeOmnibarAction(result) {
    const { type, item } = result;
    if (type === 'tab') {
      this.switchToTab(item.id);
    } else if (type === 'workspace') {
      this.restoreWorkspace(item.id);
    } else {
      this.openUrl(item.url);
    }
  }

  // --- Interaction & Events ---
  setupEventListeners() {
    // Navigation
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        
        const targetBtn = e.currentTarget;
        targetBtn.classList.add('active');
        const tabId = targetBtn.dataset.tab;
        document.getElementById(`${tabId}-content`).classList.add('active');
        
        if (tabId === 'workspaces') this.renderWorkspaces();
        if (tabId === 'favorites') this.renderFavorites();
      });
    });

    // Omnibar
    const searchInput = document.getElementById('searchInput');
    searchInput.addEventListener('input', () => this.handleOmnibarInput());
    searchInput.addEventListener('keydown', (e) => this.handleOmnibarKeydown(e));
    
    // Hide dropdown when clicking outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-box-container')) {
        document.getElementById('omnibarDropdown').style.display = 'none';
      }
    });

    // Click on omnibar item
    document.getElementById('omnibarDropdown').addEventListener('click', (e) => {
      const itemEl = e.target.closest('.omnibar-item');
      if (itemEl) {
        const index = parseInt(itemEl.dataset.index);
        this.executeOmnibarAction(this.omnibarResults[index]);
        document.getElementById('omnibarDropdown').style.display = 'none';
      }
    });

    // Global shortcut
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        searchInput.focus();
      }
    });

    // Right Panel
    document.getElementById('toggleToReadBtn').addEventListener('click', () => this.togglePanel());
    document.getElementById('closePanelBtn').addEventListener('click', () => this.togglePanel(false));

    // Batch Actions
    document.getElementById('btnGroupSelected').addEventListener('click', () => this.groupSelectedTabs());
    document.getElementById('btnReadSelected').addEventListener('click', () => this.readSelectedTabs());
    document.getElementById('btnCloseSelected').addEventListener('click', () => this.closeSelectedTabs());

    // Workspace Dialog
    document.getElementById('btnSaveWorkspace').addEventListener('click', () => this.openWorkspaceDialog());
    document.getElementById('closeWsDialogBtn').addEventListener('click', () => document.getElementById('workspaceDialog').close());
    document.getElementById('cancelWsBtn').addEventListener('click', () => document.getElementById('workspaceDialog').close());
    document.getElementById('saveWsBtn').addEventListener('click', () => this.saveWorkspace());

    // Edit Bookmark Dialog
    document.getElementById('closeEditBmDialogBtn').addEventListener('click', () => document.getElementById('editBookmarkDialog').close());
    document.getElementById('cancelEditBmBtn').addEventListener('click', () => document.getElementById('editBookmarkDialog').close());
    document.getElementById('saveEditBmBtn').addEventListener('click', async () => {
      const id = document.getElementById('editBookmarkId').value;
      const title = document.getElementById('editBookmarkTitle').value.trim();
      const url = document.getElementById('editBookmarkUrl').value.trim();
      
      const updateData = { title };
      if (url && document.getElementById('editBookmarkUrlGroup').style.display !== 'none') {
        updateData.url = url;
      }
      
      if (title) {
        await chrome.bookmarks.update(id, updateData);
        await this.fetchBookmarks();
        this.renderFavorites();
        document.getElementById('editBookmarkDialog').close();
      }
    });

    // 监听页面可见性变化，自动刷新数据
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible') {
        await this.loadData();
        await this.fetchTabs();
        this.render();
        this.renderInsightsAndCleanup();
      }
    });
  }

  // --- Other Methods (Same as before) ---
  toggleFavorite(tab) {
    if (this.isFavorite(tab.url)) {
      const bookmarkId = this.bookmarkUrls.get(tab.url);
      chrome.bookmarks.remove(bookmarkId).then(() => {
        this.fetchBookmarks().then(() => this.render());
      });
    } else {
      this.openBookmarkDialog(tab);
    }
  }

  async openBookmarkDialog(tab) {
    const dialog = document.getElementById('bookmarkDialog');
    const titleInput = document.getElementById('bookmarkTitle');
    const folderSelect = document.getElementById('bookmarkFolder');
    
    titleInput.value = tab.title;
    
    const renderFolderOptions = (nodes, depth = 0) => {
      let options = '';
      const prefix = '—'.repeat(depth) + (depth > 0 ? ' ' : '');
      for (const node of nodes) {
        if (!node.url) {
          options += `<option value="${node.id}">${prefix}${this.escapeHtml(node.title || '根目录')}</option>`;
          if (node.children) options += renderFolderOptions(node.children, depth + 1);
        }
      }
      return options;
    };
    
    const tree = await chrome.bookmarks.getTree();
    folderSelect.innerHTML = renderFolderOptions(tree[0].children);
    dialog.showModal();
    
    const saveBtn = document.getElementById('saveBookmarkBtn');
    const cancelBtn = document.getElementById('cancelBookmarkBtn');
    const closeBtn = document.getElementById('closeDialogBtn');
    
    const closeDialog = () => dialog.close();
    const saveBookmark = async () => {
      const newTitle = titleInput.value.trim();
      const parentId = folderSelect.value;
      if (newTitle) {
        await chrome.bookmarks.create({ parentId, title: newTitle, url: tab.url });
        await this.fetchBookmarks();
        this.render();
        closeDialog();
      }
    };
    
    saveBtn.replaceWith(saveBtn.cloneNode(true));
    cancelBtn.replaceWith(cancelBtn.cloneNode(true));
    closeBtn.replaceWith(closeBtn.cloneNode(true));
    
    document.getElementById('saveBookmarkBtn').addEventListener('click', saveBookmark);
    document.getElementById('cancelBookmarkBtn').addEventListener('click', closeDialog);
    document.getElementById('closeDialogBtn').addEventListener('click', closeDialog);
  }

  toggleToRead(tab) {
    const index = this.toRead.findIndex(t => t.url === tab.url);
    if (index > -1) {
      this.toRead.splice(index, 1);
      this.toReadUrls.delete(tab.url);
    } else {
      this.toRead.push({ title: tab.title, url: tab.url, favicon: this.getFavicon(tab.url), addedAt: Date.now() });
      this.toReadUrls.add(tab.url);
    }
    this.saveData();
    this.renderToRead();
    this.renderTabs();
  }

  removeFromToRead(url) {
    this.toRead = this.toRead.filter(t => t.url !== url);
    this.toReadUrls.delete(url);
    this.saveData();
    this.renderToRead();
    this.renderTabs();
  }

  async removeFromFavorites(url) {
    if (this.isFavorite(url)) {
      const bookmarkId = this.bookmarkUrls.get(url);
      await chrome.bookmarks.remove(bookmarkId);
      await this.fetchBookmarks();
      this.render();
    }
  }

  async closeTab(tabId) {
    await chrome.tabs.remove(tabId);
    await this.fetchTabs();
    this.render();
    this.renderInsightsAndCleanup();
  }

  async closeGroup(domain) {
    const tabsToClose = this.groups[domain] || [];
    const tabIds = tabsToClose.map(t => t.id);
    await chrome.tabs.remove(tabIds);
    await this.fetchTabs();
    this.render();
    this.renderInsightsAndCleanup();
  }

  async addGroupToRead(domain) {
    const tabsToAdd = this.groups[domain] || [];
    let changed = false;
    tabsToAdd.forEach(tab => {
      if (!this.isToRead(tab.url)) {
        this.toRead.push({ title: tab.title, url: tab.url, favicon: this.getFavicon(tab.url), addedAt: Date.now() });
        this.toReadUrls.add(tab.url);
        changed = true;
      }
    });
    if (changed) {
      this.saveData();
      this.renderToRead();
      this.renderTabs();
    }
  }

  toggleSelectTab(tabId) {
    if (this.selectedTabIds.has(tabId)) this.selectedTabIds.delete(tabId);
    else this.selectedTabIds.add(tabId);
    this.updateBatchActionBar();
  }

  selectAllInGroup(domain, selectAll) {
    const tabsInGroup = this.groups[domain] || [];
    tabsInGroup.forEach(tab => {
      if (selectAll) this.selectedTabIds.add(tab.id);
      else this.selectedTabIds.delete(tab.id);
    });
    tabsInGroup.forEach(tab => {
      const checkbox = document.querySelector(`.custom-checkbox[data-tab-id="${tab.id}"]`);
      if (checkbox) checkbox.checked = selectAll;
    });
    this.updateBatchActionBar();
  }

  updateBatchActionBar() {
    const bar = document.getElementById('batchActionBar');
    const countSpan = document.getElementById('selectedCount');
    const count = this.selectedTabIds.size;
    if (count > 0) {
      bar.style.display = 'flex';
      countSpan.textContent = count;
    } else {
      bar.style.display = 'none';
    }
  }

  async groupSelectedTabs() {
    const tabIds = Array.from(this.selectedTabIds);
    if (tabIds.length === 0) return;
    try {
      const groupId = await chrome.tabs.group({ tabIds });
      await chrome.tabGroups.update(groupId, { title: "新分组", collapsed: false });
      this.selectedTabIds.clear();
      this.render();
    } catch (e) {
      console.error("创建标签组失败:", e);
    }
  }

  async readSelectedTabs() {
    const tabIds = Array.from(this.selectedTabIds);
    let changed = false;
    tabIds.forEach(id => {
      const tab = this.tabs.find(t => t.id === id);
      if (tab && !this.isToRead(tab.url)) {
        this.toRead.push({ title: tab.title, url: tab.url, favicon: this.getFavicon(tab.url), addedAt: Date.now() });
        this.toReadUrls.add(tab.url);
        changed = true;
      }
    });
    if (changed) this.saveData();
    this.selectedTabIds.clear();
    this.render();
  }

  async closeSelectedTabs() {
    const tabIds = Array.from(this.selectedTabIds);
    if (tabIds.length === 0) return;
    await chrome.tabs.remove(tabIds);
    await this.fetchTabs();
    this.render();
    this.renderInsightsAndCleanup();
  }

  async switchToTab(tabId) {
    await chrome.tabs.update(tabId, { active: true });
    const tab = await chrome.tabs.get(tabId);
    chrome.windows.update(tab.windowId, { focused: true });
  }

  openUrl(url) { chrome.tabs.create({ url }); }
  search(query) { if (query.trim()) this.openUrl(`https://www.bing.com/search?q=${encodeURIComponent(query)}`); }

  toggleGroupCollapse(domain) {
    if (this.collapsedGroups.has(domain)) this.collapsedGroups.delete(domain);
    else this.collapsedGroups.add(domain);
    this.saveData();
    this.renderTabs();
  }

  toggleToReadGroupCollapse(domain) {
    if (this.collapsedToReadGroups.has(domain)) this.collapsedToReadGroups.delete(domain);
    else this.collapsedToReadGroups.add(domain);
    this.saveData();
    this.renderToRead();
  }

  togglePanel(forceOpen = null) {
    const panel = document.getElementById('rightPanel');
    const appWrapper = document.querySelector('.app-wrapper');
    const toggleBtn = document.getElementById('toggleToReadBtn');
    const isOpen = forceOpen !== null ? forceOpen : !panel.classList.contains('open');
    
    if (isOpen) {
      panel.classList.add('open');
      appWrapper.classList.add('panel-open');
      toggleBtn.classList.add('active');
      panel.setAttribute('aria-hidden', 'false');
    } else {
      panel.classList.remove('open');
      appWrapper.classList.remove('panel-open');
      toggleBtn.classList.remove('active');
      panel.setAttribute('aria-hidden', 'true');
    }
    chrome.storage.local.set({ panelOpen: isOpen });
  }

  updateToReadBadge() {
    const badge = document.getElementById('toReadBadge');
    if (this.toRead.length > 0) {
      badge.textContent = this.toRead.length;
      badge.style.display = 'block';
    } else {
      badge.style.display = 'none';
    }
  }

  render() {
    this.renderTabs();
    this.renderToRead();
    this.renderFavorites();
    this.renderWorkspaces();
    this.updateBatchActionBar();
    this.updateToReadBadge();
  }

  // --- Render Tabs ---
  renderTabs() {
    const container = document.getElementById('tabsList');
    if (this.tabs.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>
          <p>太棒了，当前没有多余的标签页需要整理！</p>
        </div>`;
      return;
    }

    let html = '';
    for (const [domain, tabs] of Object.entries(this.groups)) {
      const allSelected = tabs.length > 0 && tabs.every(t => this.selectedTabIds.has(t.id));
      const isCollapsed = this.collapsedGroups.has(domain);
      
      html += `
        <div class="tab-group ${isCollapsed ? 'collapsed' : ''}" data-domain="${this.escapeHtml(domain)}">
          <div class="tab-group-header">
            <div class="group-title-wrap">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down chevron-icon"><path d="m6 9 6 6 6-6"/></svg>
              <input type="checkbox" class="custom-checkbox group-checkbox" data-domain="${this.escapeHtml(domain)}" ${allSelected ? 'checked' : ''} title="全选本组">
              <div class="tab-group-title">
                <img src="https://www.google.com/s2/favicons?domain=${domain}&sz=32" style="width: 16px; height: 16px; border-radius: 2px;" onerror="this.style.display='none'">
                <span>${this.escapeHtml(domain)}</span>
                <span class="tab-group-count">${tabs.length}</span>
              </div>
            </div>
            <div class="batch-actions" style="opacity:0.8;">
              <button class="btn secondary-btn group-action-btn" data-action="addAllToRead" data-domain="${this.escapeHtml(domain)}" title="将本组全部添加到待看"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg> 批量待看</button>
              <button class="btn danger-btn group-action-btn" data-action="closeAll" data-domain="${this.escapeHtml(domain)}" title="关闭本组所有网页"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg> 批量关闭</button>
            </div>
          </div>
          <div class="tab-group-content">
            ${tabs.map(tab => this.renderTabItem(tab)).join('')}
          </div>
        </div>
      `;
    }
    container.innerHTML = html;

    const newContainer = container.cloneNode(true);
    container.parentNode.replaceChild(newContainer, container);
    
    newContainer.addEventListener('click', (e) => {
      const groupHeader = e.target.closest('.tab-group-header');
      const tabItem = e.target.closest('.tab-item');
      const tabActionBtn = e.target.closest('.tab-action-btn');
      const groupActionBtn = e.target.closest('.group-action-btn');
      
      if (e.target.classList.contains('custom-checkbox')) {
        e.stopPropagation();
        if (e.target.classList.contains('group-checkbox')) {
          this.selectAllInGroup(e.target.dataset.domain, e.target.checked);
        } else {
          const tabId = parseInt(e.target.dataset.tabId);
          this.toggleSelectTab(tabId);
        }
        return;
      }

      if (groupActionBtn) {
        e.stopPropagation();
        const action = groupActionBtn.dataset.action;
        const domain = groupActionBtn.dataset.domain;
        if (action === 'closeAll') this.closeGroup(domain);
        else if (action === 'addAllToRead') this.addGroupToRead(domain);
        return;
      }

      if (groupHeader) {
        const domain = groupHeader.closest('.tab-group').dataset.domain;
        this.toggleGroupCollapse(domain);
        return;
      }

      if (tabActionBtn) {
        e.stopPropagation();
        const btn = tabActionBtn;
        if (btn.classList.contains('close')) {
          const tabId = parseInt(btn.dataset.tabId);
          this.closeTab(tabId);
        } else if (btn.classList.contains('favorite')) {
          const tab = JSON.parse(btn.dataset.tab);
          this.toggleFavorite(tab);
        } else if (btn.classList.contains('toread')) {
          const tab = JSON.parse(btn.dataset.tab);
          this.toggleToRead(tab);
        }
        return;
      }

      if (tabItem) {
        const tabId = parseInt(tabItem.dataset.tabId);
        this.switchToTab(tabId);
      }
    });
  }

  renderTabItem(tab) {
    const favIconUrl = this.getFavicon(tab.url);
    const isFav = this.isFavorite(tab.url);
    const isRead = this.isToRead(tab.url);
    const isSelected = this.selectedTabIds.has(tab.id);

    const starIcon = isFav 
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    const readIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`;
    const closeIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;

    return `
      <div class="tab-item" data-tab-id="${tab.id}">
        <input type="checkbox" class="custom-checkbox" aria-label="选择网页 ${this.escapeHtml(tab.title || '')}" data-tab-id="${tab.id}" ${isSelected ? 'checked' : ''}>
        <div class="tab-favicon" aria-hidden="true">
          <img src="${favIconUrl}" alt="" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%2364748b%22><path d=%22M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5%22/></svg>'">
        </div>
        <div class="tab-info">
          <div class="tab-title" title="${this.escapeHtml(tab.title || '')}">${this.escapeHtml(tab.title || '新标签页')}</div>
          <div class="tab-url" title="${this.escapeHtml(tab.url || '')}">${this.escapeHtml(tab.url || '')}</div>
        </div>
        <div class="tab-actions">
          <button class="tab-action-btn favorite ${isFav ? 'active' : ''}" data-tab='${JSON.stringify({ id: tab.id, url: tab.url, title: tab.title }).replace(/'/g, "&apos;")}' title="${isFav ? '取消书签' : '添加书签'}">${starIcon}</button>
          <button class="tab-action-btn toread ${isRead ? 'active' : ''}" data-tab='${JSON.stringify({ id: tab.id, url: tab.url, title: tab.title }).replace(/'/g, "&apos;")}' title="${isRead ? '从待看移除' : '添加到待看'}">${readIcon}</button>
          <button class="tab-action-btn close" data-tab-id="${tab.id}" title="关闭网页">${closeIcon}</button>
        </div>
      </div>
    `;
  }

  // --- Render ToRead ---
  renderToRead() {
    const container = document.getElementById('toreadList');
    if (this.toRead.length === 0) {
      container.innerHTML = `
        <div class="empty-state small">
          <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 22h-2"/><path d="M20 15v2h-2"/><path d="M4 19.5V15"/><path d="M20 8v3"/><path d="M18 2h2v2"/><path d="M4 11V9"/><path d="M12 2h2"/><path d="M12 22h2"/><path d="M12 17h2"/><path d="M8 2h2"/><path d="M4 5V2.5a.5.5 0 0 1 .5-.5h2"/><path d="M4 22v-1.5a1.5 1.5 0 0 1 1.5-1.5h2"/></svg>
          <p>清空啦！目前没有待看网页</p>
        </div>`;
      return;
    }

    const toReadGroups = {};
    this.toRead.forEach(item => {
      const rootDomain = this.getRootDomain(item.url);
      if (!toReadGroups[rootDomain]) toReadGroups[rootDomain] = [];
      toReadGroups[rootDomain].push(item);
    });

    let html = '';
    for (const [domain, items] of Object.entries(toReadGroups)) {
      const isCollapsed = this.collapsedToReadGroups.has(domain);
      html += `
        <div class="toread-group ${isCollapsed ? 'collapsed' : ''}" data-domain="${this.escapeHtml(domain)}">
          <div class="toread-group-header">
            <div class="group-title-wrap">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down chevron-icon"><path d="m6 9 6 6 6-6"/></svg>
              <img src="https://www.google.com/s2/favicons?domain=${domain}&sz=32" style="width: 14px; height: 14px; border-radius: 2px;" onerror="this.style.display='none'">
              <span class="domain-name">${this.escapeHtml(domain)}</span>
              <span class="toread-badge">${items.length}</span>
            </div>
          </div>
          <div class="toread-group-content">
            ${items.map(item => `
              <div class="toread-item" data-url="${this.escapeHtml(item.url)}">
                <div class="tab-favicon">
                  <img src="${item.favicon}" alt="" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%2364748b%22><path d=%22M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5%22/></svg>'">
                </div>
                <div class="tab-info">
                  <div class="tab-title" title="${this.escapeHtml(item.title)}">${this.escapeHtml(item.title)}</div>
                  <div class="tab-url" title="${this.escapeHtml(item.url)}">${this.escapeHtml(item.url)}</div>
                </div>
                <button class="tab-action-btn close" data-url="${this.escapeHtml(item.url)}" title="标为已读并移除">
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </button>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }
    
    container.innerHTML = html;
    const newContainer = container.cloneNode(true);
    container.parentNode.replaceChild(newContainer, container);

    newContainer.addEventListener('click', (e) => {
      const groupHeader = e.target.closest('.toread-group-header');
      const item = e.target.closest('.toread-item');
      const closeBtn = e.target.closest('.tab-action-btn.close');

      if (groupHeader) {
        const domain = groupHeader.closest('.toread-group').dataset.domain;
        this.toggleToReadGroupCollapse(domain);
        return;
      }
      if (closeBtn && item) {
        e.stopPropagation();
        this.removeFromToRead(closeBtn.dataset.url);
        return;
      }
      if (item) this.openUrl(item.dataset.url);
    });
  }

  // --- Render Favorites (Bookmark Tree) ---
  renderFavorites() {
    const container = document.getElementById('favoritesList');
    if (this.bookmarkTree.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>
          <p>暂无书签，赶快去收藏几个常逛的网站吧</p>
        </div>`;
      return;
    }

    const renderNode = (node) => {
      let html = '';
      if (node.url) {
        // Bookmark Item
        const favIconUrl = this.getFavicon(node.url);
        html += `
          <div class="bookmark-node" data-id="${node.id}" data-url="${this.escapeHtml(node.url)}">
            <div class="bookmark-node-info" title="${this.escapeHtml(node.title || node.url)}">
              <div class="bookmark-favicon">
                <img src="${favIconUrl}" alt="" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%2364748b%22><path d=%22M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5%22/></svg>'">
              </div>
              <span class="bookmark-node-title">${this.escapeHtml(node.title || node.url)}</span>
            </div>
            <div class="bookmark-actions">
              <button class="bm-action-btn edit" data-id="${node.id}" data-title="${this.escapeHtml(node.title || '')}" data-url="${this.escapeHtml(node.url)}" title="编辑">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
              </button>
              <button class="bm-action-btn delete" data-id="${node.id}" title="删除">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
              </button>
            </div>
          </div>
        `;
      } else {
        // Folder
        const isOpen = this.expandedFolders.has(node.id);
        const isRoot = !node.parentId || node.parentId === '0'; // 隐藏根文件夹的编辑删除按钮
        html += `
          <div class="bookmark-folder" data-id="${node.id}">
            <div class="folder-header ${isOpen ? 'open' : ''}" data-id="${node.id}">
              <div class="bookmark-node-info">
                <svg class="folder-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>
                <span class="bookmark-node-title">${this.escapeHtml(node.title || '无标题文件夹')}</span>
              </div>
              ${!isRoot ? `
              <div class="bookmark-actions">
                <button class="bm-action-btn edit" data-id="${node.id}" data-title="${this.escapeHtml(node.title || '')}" data-url="" title="编辑文件夹">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
                </button>
                <button class="bm-action-btn delete" data-id="${node.id}" title="删除文件夹及内容">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                </button>
              </div>
              ` : ''}
            </div>
            <div class="folder-content ${isOpen ? 'open' : ''}" id="folder-${node.id}">
              ${node.children ? node.children.map(renderNode).join('') : ''}
            </div>
          </div>
        `;
      }
      return html;
    };

    let html = '<div class="bookmark-tree">';
    html += this.bookmarkTree.map(renderNode).join('');
    html += '</div>';
    
    container.innerHTML = html;

    const newContainer = container.cloneNode(true);
    container.parentNode.replaceChild(newContainer, container);

    newContainer.addEventListener('click', (e) => {
      e.stopPropagation();
      const editBtn = e.target.closest('.bm-action-btn.edit');
      const deleteBtn = e.target.closest('.bm-action-btn.delete');
      const folderHeader = e.target.closest('.folder-header');
      const bookmarkNode = e.target.closest('.bookmark-node');

      if (editBtn) {
        this.openEditBookmarkDialog(editBtn.dataset.id, editBtn.dataset.title, editBtn.dataset.url);
        return;
      }
      if (deleteBtn) {
        if (confirm('确定要删除吗？如果这是文件夹，将删除内部所有书签！')) {
          chrome.bookmarks.removeTree(deleteBtn.dataset.id).then(() => {
            this.fetchBookmarks().then(() => this.renderFavorites());
          });
        }
        return;
      }
      if (folderHeader) {
        const folderId = folderHeader.dataset.id;
        if (this.expandedFolders.has(folderId)) {
          this.expandedFolders.delete(folderId);
        } else {
          this.expandedFolders.add(folderId);
        }
        this.renderFavorites();
        return;
      }
      if (bookmarkNode) {
        this.openUrl(bookmarkNode.dataset.url);
      }
    });
  }

  openEditBookmarkDialog(id, title, url) {
    const dialog = document.getElementById('editBookmarkDialog');
    document.getElementById('editBookmarkId').value = id;
    document.getElementById('editBookmarkTitle').value = title;
    
    const urlInput = document.getElementById('editBookmarkUrl');
    const urlGroup = document.getElementById('editBookmarkUrlGroup');
    
    if (url) {
      urlInput.value = url;
      urlGroup.style.display = 'flex';
    } else {
      urlInput.value = '';
      urlGroup.style.display = 'none'; // 文件夹不显示 URL 输入框
    }
    
    dialog.showModal();
  }

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new TabManager();
});
