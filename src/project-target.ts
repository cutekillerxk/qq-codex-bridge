import { digest, PublicError, type Settings, type ThreadInfo } from './core.ts';
import { type Store } from './store.ts';
import { samePath } from './rpc.ts';

export type Selected = {
  id: string; fork?: boolean; title?: string; fromHistory?: boolean;
  ordinary?: boolean; desktopSource?: boolean; bridgeSource?: boolean; desktopLinked?:boolean;
};
type Outside = {cwd: string; project: string};
export type ProjectView = {name:string; scope:string; selected?:Selected};

export const chooseProjectHint = '原项目已移除或目录已变化，消息没有发送。请发 /项目 选择目录，或从历史列表重新选择会话。';

// The canonical directory is the stable identity. Aliases can be edited freely.
// The fallback directory is a starting point for browsing only, never for a write.
export class ProjectTarget {
  private settings: Settings;
  private store: Store;
  private current: string;

  constructor(s:Settings,store:Store) {
    this.settings=s;
    this.store=store;
    const names=Object.keys(s.projects);
    if (!names.length) throw new PublicError('没有可用的工作目录，请检查项目设置。');
    const alias=store.get<string>('project');
    const path=store.get<string>('projectCwd');
    const matches=path ? names.filter(k=>samePath(s.projects[k],path)) : [];
    const match=path ? (matches.length===1?matches[0]:undefined) :
      alias && Object.hasOwn(s.projects,alias) ? alias : undefined;
    const external=store.get<Outside>(this.outsideKey);
    const allowed=!!this.outside;
    const added=allowed && external && names.find(k=>samePath(s.projects[k],external.cwd));
    this.current=added || match || names[0];
    // v2.4.2 only remembered the alias. Capture the directory on first launch,
    // before a settings save can rename it or change the order of the list.
    store.transaction(()=>{
      if (external && !allowed) store.drop(this.outsideKey);
      if (added) this.selectProject(added);
      else if ((external && !allowed) || (!match && (path || alias || s.unavailableProjects?.length))) {
        store.put('projectNeedsChoice',true);
      } else if (!this.blocked) {
        this.writeLocation(this.current);
      }
    });
  }

  private get outsideKey() { return 'outside:'+this.store.get<string>('owner'); }
  private get previousKey() { return 'previous:'+this.store.get<string>('owner'); }
  get previous() { return this.store.get<{id:string;cwd:string}>(this.previousKey); }
  get blocked() { return this.store.get<boolean>('projectNeedsChoice')===true && !this.outside; }
  get project() { return this.current; }
  get outside() {
    if (this.settings.localHistory && this.settings.historyScope==='all') return this.store.get<Outside>(this.outsideKey);
  }
  get cwd() { return this.outside?.cwd ?? this.settings.projects[this.current]; }
  private directoryScope(dir:string) {
    return digest(this.store.get<string>('owner')+'\0'+dir);
  }
  get scope() { return this.directoryScope(this.blocked ? 'unselected' : this.cwd); }
  get threadKey() { return 'thread:'+this.scope; }
  get selected() {
    if (this.blocked) return;
    return this.selection(this.scope);
  }
  private selection(scope:string) {
    const saved=this.store.get<Selected>('thread:'+scope);
    if (saved && !this.settings.localHistory && (saved.fromHistory || saved.fork || !saved.bridgeSource)) return;
    return saved;
  }
  // Read the prospective location without changing the active directory.
  previewProject(name:string):ProjectView {
    if (!Object.hasOwn(this.settings.projects,name)) throw new PublicError('只能使用电脑端配置过的项目名，发 /项目 查看。');
    const scope=this.directoryScope(this.settings.projects[name]);
    return {name,scope,selected:this.selection(scope)};
  }
  assertCanCreate() {
    if (this.blocked || this.outside && this.store.get<boolean>('projectNeedsChoice')) throw new PublicError(chooseProjectHint);
  }
  remember(nextId?:string) {
    const old=this.selected;
    if (this.settings.localHistory && old && !old.fork && old.id!==nextId) {
      this.store.put(this.previousKey,{id:old.id,cwd:this.cwd});
    }
  }
  private writeLocation(name:string) {
    this.store.put('project',name);
    this.store.put('projectCwd',this.settings.projects[name]);
  }
  private selectProject(name:string) {
    if (!Object.hasOwn(this.settings.projects,name)) throw new PublicError('请在电脑端选择已配置的项目。');
    this.writeLocation(name);
    this.store.drop(this.outsideKey);
    this.store.drop('projectNeedsChoice');
    this.current=name;
  }
  private atomic(fn:()=>void) {
    const prior=this.current;
    try { this.store.transaction(fn); }
    catch(error) {this.current=prior;throw error;}
  }
  switchProject(name:string) {
    this.atomic(()=>{
      if (!samePath(this.cwd,this.settings.projects[name] || '')) this.remember();
      this.selectProject(name);
    });
  }
  select(item:ThreadInfo, fork:boolean, desktopLinked=false) {
    this.atomic(()=>{
      this.remember(item.id);
      if (item.chatOnly) {
        // A deliberate external selection resolves an obsolete scope warning
        // only if the original base project is still unambiguous.
        const base=this.store.get<string>('projectCwd');
        const alias=this.store.get<string>('project');
        if (base ? samePath(this.settings.projects[this.current],base) : alias===this.current) {
          this.writeLocation(this.current);
          this.store.drop('projectNeedsChoice');
        }
        this.store.put(this.outsideKey,{cwd:item.cwd,project:item.project});
      } else this.selectProject(item.project!);
      this.store.put(this.threadKey,{id:item.id,title:item.title,fork,fromHistory:true,
        desktopSource:item.desktopSource,bridgeSource:item.bridgeSource,desktopLinked} satisfies Selected);
    });
  }
  newThread() {
    this.assertCanCreate();
    this.atomic(()=>{
      this.remember();
      if (this.outside) this.selectProject(this.current);
      this.store.drop(this.threadKey);
    });
  }
}
