use std::{
    collections::HashMap,
    ffi::{c_char, c_void},
};

use serde::{Deserialize, Serialize};
use snafu::ResultExt;

use crate::{
    apr::{self, AprArray},
    error::{self, builder},
    extensions::Canonicalization,
    subversion::{
        context::{Depth, NodeKind, RevisionNumber},
        ffi, svn_no_error,
        wc::{WorkingCopyConflictAction, WorkingCopyConflictReason, WorkingCopyOperation},
        SubversionError,
    },
    utils::{CStringer, Pointer, SubversionStringer},
};

use super::Context;

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictWalkOptions {
    local_absolute_path: String,
    depth: Depth,
}

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictWalkResult {
    conflicts: Vec<Conflict>,
}

#[svnexus_macro::enum_converter(repr_type = ffi::svn_client_conflict_option_id_t)]
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, ts_rs::TS,
)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ConflictOptionId {
    Undefined = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_undefined,
    Postpone = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_postpone,
    BaseText = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_base_text,
    IncomingText = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_text,
    WorkingText = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_working_text,
    IncomingTextWhereConflicted = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_text_where_conflicted,
    WorkingTextWhereConflicted = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_working_text_where_conflicted,
    MergedText = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_merged_text,
    Unspecified = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_unspecified,
    AcceptCurrentWcState =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_accept_current_wc_state,
    UpdateMoveDestination =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_update_move_destination,
    UpdateAnyMovedAwayChildren = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_update_any_moved_away_children,
    IncomingAddIgnore =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_add_ignore,
    IncomingAddedFileTextMerge = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_added_file_text_merge,
    IncomingAddedFileReplaceAndMerge = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_added_file_replace_and_merge,
    IncomingAddedDirMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_added_dir_merge,
    IncomingAddedDirReplace =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_added_dir_replace,
    IncomingAddedDirReplaceAndMerge = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_added_dir_replace_and_merge,
    IncomingDeleteIgnore =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_delete_ignore,
    IncomingDeleteAccept =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_delete_accept,
    IncomingMoveFileTextMerge = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_move_file_text_merge,
    IncomingMoveDirMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_incoming_move_dir_merge,
    LocalMoveFileTextMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_local_move_file_text_merge,
    LocalMoveDirMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_local_move_dir_merge,
    SiblingMoveFileTextMerge = ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_sibling_move_file_text_merge,
    SiblingMoveDirMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_sibling_move_dir_merge,
    BothMovedFileMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_both_moved_file_merge,
    BothMovedFileMoveMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_both_moved_file_move_merge,
    BothMovedDirMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_both_moved_dir_merge,
    BothMovedDirMoveMerge =
        ffi::svn_client_conflict_option_id_t_svn_client_conflict_option_both_moved_dir_move_merge,
}

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictOption {
    id: ConflictOptionId,
    label: String,
    description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictPropertyValue {
    base_value: Option<String>,
    working_value: Option<String>,
    incoming_old_value: Option<String>,
    incoming_new_value: Option<String>,
}

// #[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
// #[serde(rename_all = "camelCase")]
// #[ts(export)]
// pub struct ConflictInfo {
//     local_absolute_path: String,
//     operation: WorkingCopyOperation,
//     incoming_change: WorkingCopyConflictAction,
//     local_change: WorkingCopyConflictReason,
//     recommended_option_id: ConflictOptionId,
// }

/// 文本冲突详情：四份内容路径 + 可用解析方案。
///
/// merge 冲突时 `base_absolute_path` / `incoming_old_absolute_path` 可能为 `None`
/// （见 `svn_client_conflict_text_get_contents`）。
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictText {
    mime_type: Option<String>,
    base_absolute_path: Option<String>,
    working_absolute_path: Option<String>,
    incoming_old_absolute_path: Option<String>,
    incoming_new_absolute_path: Option<String>,
    resolution_options: Vec<ConflictOption>,
}

/// 属性冲突详情：按属性名一组四值 + 描述 + 可用解析方案。
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictProperty {
    properties: HashMap<String, ConflictPropertyValue>,
    description: Option<String>,
    resolution_options: Vec<ConflictOption>,
}

/// 树冲突详情：受害者节点类型 + 可用解析方案。
///
/// 不调用 `svn_client_conflict_tree_get_details`，避免 walk 期间访问仓库。
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictTree {
    victim_node_kind: NodeKind,
    resolution_options: Vec<ConflictOption>,
}

/// 单个冲突节点的完整快照（可同时含文本 / 属性 / 树冲突）。
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Conflict {
    local_path: String,
    operation: WorkingCopyOperation,
    incoming_change: WorkingCopyConflictAction,
    local_change: WorkingCopyConflictReason,
    recommended_option_id: ConflictOptionId,
    repos_root_url: Option<String>,
    repos_uuid: Option<String>,
    incoming_old_repos_relpath: Option<String>,
    incoming_old_pegrev: Option<RevisionNumber>,
    incoming_old_node_kind: NodeKind,
    incoming_new_repos_relpath: Option<String>,
    incoming_new_pegrev: Option<RevisionNumber>,
    incoming_new_node_kind: NodeKind,
    text: Option<ConflictText>,
    property: Option<ConflictProperty>,
    tree: Option<ConflictTree>,
}

unsafe fn collect_resolution_options(
    options_array: *mut ffi::apr_array_header_t,
    pool: *mut ffi::apr_pool_t,
) -> Vec<ConflictOption> {
    if options_array.is_null() {
        return Vec::new();
    }

    let option_ptrs = options_array.to_vec(|ptr| ptr as *mut ffi::svn_client_conflict_option_t);

    option_ptrs
        .into_iter()
        .map(|option| {
            let id = ffi::svn_client_conflict_option_get_id(option);
            let id = ConflictOptionId::try_from(id).unwrap_or(ConflictOptionId::Unspecified);
            let label = ffi::svn_client_conflict_option_get_label(option, pool)
                .to_str()
                .to_string();
            let description = ffi::svn_client_conflict_option_get_description(option, pool)
                .to_str()
                .to_string();
            ConflictOption {
                id,
                label,
                description,
            }
        })
        .collect()
}

unsafe fn conflict_text_from(
    conflict: *mut ffi::svn_client_conflict_t,
    ctx: *mut ffi::svn_client_ctx_t,
    pool: *mut ffi::apr_pool_t,
) -> error::Result<ConflictText> {
    let mime_type = ffi::svn_client_conflict_text_get_mime_type(conflict).to_nullable_string();

    let mut base_absolute_path: *const c_char = std::ptr::null();
    let mut working_absolute_path: *const c_char = std::ptr::null();
    let mut incoming_old_absolute_path: *const c_char = std::ptr::null();
    let mut incoming_new_absolute_path: *const c_char = std::ptr::null();

    let error = ffi::svn_client_conflict_text_get_contents(
        base_absolute_path.pointer_mut(),
        working_absolute_path.pointer_mut(),
        incoming_old_absolute_path.pointer_mut(),
        incoming_new_absolute_path.pointer_mut(),
        conflict,
        pool,
        pool,
    );
    SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;

    let base_absolute_path = base_absolute_path.to_nullable_string();
    let working_absolute_path = working_absolute_path.to_nullable_string();
    let incoming_old_absolute_path = incoming_old_absolute_path.to_nullable_string();
    let incoming_new_absolute_path = incoming_new_absolute_path.to_nullable_string();

    let mut options: *mut ffi::apr_array_header_t = std::ptr::null_mut();
    let error = ffi::svn_client_conflict_text_get_resolution_options(
        options.pointer_mut(),
        conflict,
        ctx,
        pool,
        pool,
    );
    SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
    let resolution_options = collect_resolution_options(options, pool);

    Ok(ConflictText {
        mime_type,
        base_absolute_path,
        working_absolute_path,
        incoming_old_absolute_path,
        incoming_new_absolute_path,
        resolution_options,
    })
}

unsafe fn conflict_property_from(
    conflict: *mut ffi::svn_client_conflict_t,
    ctx: *mut ffi::svn_client_ctx_t,
    property_names: *mut ffi::apr_array_header_t,
    pool: *mut ffi::apr_pool_t,
) -> error::Result<ConflictProperty> {
    let mut properties = HashMap::new();
    if !property_names.is_null() {
        for propname in property_names.to_vec(|ptr| ptr) {
            let mut base_value: *const ffi::svn_string_t = std::ptr::null();
            let mut working_value: *const ffi::svn_string_t = std::ptr::null();
            let mut incoming_old_value: *const ffi::svn_string_t = std::ptr::null();
            let mut incoming_new_value: *const ffi::svn_string_t = std::ptr::null();

            let error = ffi::svn_client_conflict_prop_get_propvals(
                base_value.pointer_mut(),
                working_value.pointer_mut(),
                incoming_old_value.pointer_mut(),
                incoming_new_value.pointer_mut(),
                conflict,
                propname,
                pool,
            );
            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;

            properties.insert(
                propname.to_str().to_string(),
                ConflictPropertyValue {
                    base_value: base_value.to_nullable_string(),
                    working_value: working_value.to_nullable_string(),
                    incoming_old_value: incoming_old_value.to_nullable_string(),
                    incoming_new_value: incoming_new_value.to_nullable_string(),
                },
            );
        }
    }

    let mut description: *const c_char = std::ptr::null();
    let error = ffi::svn_client_conflict_prop_get_description(
        description.pointer_mut(),
        conflict,
        pool,
        pool,
    );
    SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
    let description = description.to_nullable_string();

    let mut options: *mut ffi::apr_array_header_t = std::ptr::null_mut();
    let error = ffi::svn_client_conflict_prop_get_resolution_options(
        options.pointer_mut(),
        conflict,
        ctx,
        pool,
        pool,
    );
    SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
    let resolution_options = collect_resolution_options(options, pool);

    Ok(ConflictProperty {
        properties,
        description,
        resolution_options,
    })
}

unsafe fn conflict_tree_from(
    conflict: *mut ffi::svn_client_conflict_t,
    ctx: *mut ffi::svn_client_ctx_t,
    pool: *mut ffi::apr_pool_t,
) -> error::Result<ConflictTree> {
    // 不调用 tree_get_details：可能访问仓库，walk 场景下代价过高
    let victim_node_kind =
        NodeKind::try_from(ffi::svn_client_conflict_tree_get_victim_node_kind(conflict))
            .unwrap_or(NodeKind::Unknown);

    let mut options: *mut ffi::apr_array_header_t = std::ptr::null_mut();
    let error = ffi::svn_client_conflict_tree_get_resolution_options(
        options.pointer_mut(),
        conflict,
        ctx,
        pool,
        pool,
    );
    SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
    let resolution_options = collect_resolution_options(options, pool);

    Ok(ConflictTree {
        victim_node_kind,
        resolution_options,
    })
}

impl Conflict {
    /// 从一个冲突对象读出完整信息。`conflict` 生命周期遵循 SVN 约定：
    /// walk 回调里只能在回调内使用，不能跨回调持有。
    pub fn from(
        conflict: *mut ffi::svn_client_conflict_t,
        ctx: *mut ffi::svn_client_ctx_t,
    ) -> error::Result<Self> {
        let mut pool = unsafe { apr::Pool::create() };
        let pool_ptr = pool.as_mut_ptr();

        unsafe {
            let local_path = ffi::svn_client_conflict_get_local_abspath(conflict)
                .to_str()
                .to_string();

            let operation =
                WorkingCopyOperation::try_from(ffi::svn_client_conflict_get_operation(conflict))
                    .expect("Invalid conflict operation");

            let incoming_change = WorkingCopyConflictAction::try_from(
                ffi::svn_client_conflict_get_incoming_change(conflict),
            )
            .expect("Invalid incoming change conflict action");

            let local_change = WorkingCopyConflictReason::try_from(
                ffi::svn_client_conflict_get_local_change(conflict),
            )
            .expect("Invalid local change conflict reason");

            let recommended_option_id = ConflictOptionId::try_from(
                ffi::svn_client_conflict_get_recommended_option_id(conflict),
            )
            .unwrap_or(ConflictOptionId::Unspecified);

            let mut repos_root_url: *const c_char = std::ptr::null();
            let mut repos_uuid: *const c_char = std::ptr::null();
            let error = ffi::svn_client_conflict_get_repos_info(
                repos_root_url.pointer_mut(),
                repos_uuid.pointer_mut(),
                conflict,
                pool_ptr,
                pool_ptr,
            );
            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
            let repos_root_url = repos_root_url.to_nullable_string();
            let repos_uuid = repos_uuid.to_nullable_string();

            // SVN_INVALID_REVNUM == -1：无对应版本时转为 None
            let mut incoming_old_repos_relpath: *const c_char = std::ptr::null();
            let mut incoming_old_pegrev: ffi::svn_revnum_t = -1;
            let mut incoming_old_node_kind: ffi::svn_node_kind_t =
                ffi::svn_node_kind_t_svn_node_none;
            let error = ffi::svn_client_conflict_get_incoming_old_repos_location(
                incoming_old_repos_relpath.pointer_mut(),
                incoming_old_pegrev.pointer_mut(),
                incoming_old_node_kind.pointer_mut(),
                conflict,
                pool_ptr,
                pool_ptr,
            );
            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
            let incoming_old_repos_relpath = incoming_old_repos_relpath.to_nullable_string();
            let incoming_old_pegrev: Option<RevisionNumber> = incoming_old_pegrev.try_into().ok();
            let incoming_old_node_kind =
                NodeKind::try_from(incoming_old_node_kind).unwrap_or(NodeKind::None);

            let mut incoming_new_repos_relpath: *const c_char = std::ptr::null();
            let mut incoming_new_pegrev: ffi::svn_revnum_t = -1;
            let mut incoming_new_node_kind: ffi::svn_node_kind_t =
                ffi::svn_node_kind_t_svn_node_none;
            let error = ffi::svn_client_conflict_get_incoming_new_repos_location(
                incoming_new_repos_relpath.pointer_mut(),
                incoming_new_pegrev.pointer_mut(),
                incoming_new_node_kind.pointer_mut(),
                conflict,
                pool_ptr,
                pool_ptr,
            );
            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
            let incoming_new_repos_relpath = incoming_new_repos_relpath.to_nullable_string();
            let incoming_new_pegrev: Option<RevisionNumber> = incoming_new_pegrev.try_into().ok();
            let incoming_new_node_kind =
                NodeKind::try_from(incoming_new_node_kind).unwrap_or(NodeKind::None);

            let mut text_conflicted: ffi::svn_boolean_t = 0;
            let mut property_conflicted: *mut ffi::apr_array_header_t = std::ptr::null_mut();
            let mut tree_conflicted: ffi::svn_boolean_t = 0;
            let error = ffi::svn_client_conflict_get_conflicted(
                text_conflicted.pointer_mut(),
                property_conflicted.pointer_mut(),
                tree_conflicted.pointer_mut(),
                conflict,
                pool_ptr,
                pool_ptr,
            );
            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;

            let text = if text_conflicted != 0 {
                Some(conflict_text_from(conflict, ctx, pool_ptr)?)
            } else {
                None
            };

            // get_conflicted 总是写出数组（无属性冲突时为空数组，不会是 null）
            let has_property_conflict =
                !property_conflicted.is_null() && (*property_conflicted).nelts > 0;
            let property = if has_property_conflict {
                Some(conflict_property_from(
                    conflict,
                    ctx,
                    property_conflicted,
                    pool_ptr,
                )?)
            } else {
                None
            };

            let tree = if tree_conflicted != 0 {
                Some(conflict_tree_from(conflict, ctx, pool_ptr)?)
            } else {
                None
            };

            Ok(Self {
                local_path,
                operation,
                incoming_change,
                local_change,
                recommended_option_id,
                repos_root_url,
                repos_uuid,
                incoming_old_repos_relpath,
                incoming_old_pegrev,
                incoming_old_node_kind,
                incoming_new_repos_relpath,
                incoming_new_pegrev,
                incoming_new_node_kind,
                text,
                property,
                tree,
            })
        }
    }

    //     /// 拆成 walk 结果用的 `Conflict` 条目：一个节点可同时产生多条。
    //     fn into_conflicts(self) -> Vec<Conflict> {
    //         let info = ConflictInfo {
    //             local_absolute_path: self.local_path,
    //             operation: self.operation,
    //             incoming_change: self.incoming_change,
    //             local_change: self.local_change,
    //             recommended_option_id: self.recommended_option_id,
    //         };
    //
    //         let mut conflicts = Vec::new();
    //
    //         if let Some(text) = self.text {
    //             conflicts.push(Conflict::Text {
    //                 base_absolute_path: text.base_absolute_path,
    //                 working_absolute_path: text.working_absolute_path,
    //                 incoming_old_absolute_path: text.incoming_old_absolute_path,
    //                 incoming_new_absolute_path: text.incoming_new_absolute_path,
    //                 info: info.clone(),
    //             });
    //         }
    //
    //         if let Some(property) = self.property {
    //             conflicts.push(Conflict::Property {
    //                 properties: property.properties,
    //                 description: property.description,
    //                 info: info.clone(),
    //             });
    //         }
    //
    //         if let Some(tree) = self.tree {
    //             conflicts.push(Conflict::Tree {
    //                 info,
    //                 victim_node_kind: tree.victim_node_kind,
    //             });
    //         }
    //
    //         conflicts
    //     }
}

// impl From<*mut ffi::svn_client_conflict_t> for ConflictInfo {
//     fn from(value: *mut ffi::svn_client_conflict_t) -> Self {
//         unsafe {
//             let local_absolute_path = ffi::svn_client_conflict_get_local_abspath(value)
//                 .to_str()
//                 .to_string();
//             let operation = ffi::svn_client_conflict_get_operation(value)
//                 .try_into()
//                 .expect("Unexpected failure");
//             let incoming_change = ffi::svn_client_conflict_get_incoming_change(value)
//                 .try_into()
//                 .expect("Unexpected failure");
//             let local_change = ffi::svn_client_conflict_get_local_change(value)
//                 .try_into()
//                 .expect("Unexpected failure");
//             let recommended_option_id = ffi::svn_client_conflict_get_recommended_option_id(value)
//                 .try_into()
//                 .expect("Unexpected failure");
//             ConflictInfo {
//                 local_absolute_path,
//                 operation,
//                 incoming_change,
//                 local_change,
//                 recommended_option_id,
//             }
//         }
//     }
// }

// #[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
// #[serde(rename_all = "camelCase")]
// #[ts(export)]
// pub enum Conflict {
//     #[serde(rename_all = "camelCase")]
//     Text {
//         info: ConflictInfo,
//         base_absolute_path: Option<String>,
//         working_absolute_path: Option<String>,
//         incoming_old_absolute_path: Option<String>,
//         incoming_new_absolute_path: Option<String>,
//     },
//     #[serde(rename_all = "camelCase")]
//     Property {
//         info: ConflictInfo,
//         properties: HashMap<String, ConflictPropertyValue>,
//         description: Option<String>,
//     },
//     #[serde(rename_all = "camelCase")]
//     Tree {
//         info: ConflictInfo,
//         victim_node_kind: NodeKind,
//     },
// }

/// 把 Rust 侧错误转回 `svn_error_t*`，供 walk 回调返回。
unsafe fn conflict_error_to_svn(err: &error::Error) -> *mut ffi::svn_error_t {
    let (apr_err, message) = match err {
        error::Error::SubversionError { source, .. } => {
            (source.status as ffi::apr_status_t, source.msg.clone())
        }
        other => (
            ffi::svn_errno_t_SVN_ERR_WC_CONFLICT_RESOLVER_FAILURE as ffi::apr_status_t,
            other.to_string(),
        ),
    };
    let message = format!("{message}\0");
    ffi::svn_error_create(
        apr_err,
        std::ptr::null_mut(),
        message.as_ptr() as *const c_char,
    )
}

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictGetOptions {
    local_abspath: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConflictResolveOptions {
    local_abspath: String,
    text_resolution: Option<ConflictOptionId>,
    property_resolution: Option<ConflictOptionId>,
    property_name: Option<String>,
    tree_resolution: Option<ConflictOptionId>,
}

impl Context {
    pub fn conflict_resolve(&mut self, opts: ConflictResolveOptions) -> error::Result<()> {
        unsafe {
            let mut pool = apr::Pool::create();
            let mut conflict: *mut ffi::svn_client_conflict_t = std::ptr::null_mut();
            let path = pool.canonicalize_relpath(&opts.local_abspath)?;
            let error = ffi::svn_client_conflict_get(
                conflict.pointer_mut(),
                path,
                self.ctx(),
                pool.as_mut_ptr(),
                pool.as_mut_ptr(),
            );
            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;

            if let Some(resolution) = opts.text_resolution {
                let error = ffi::svn_client_conflict_text_resolve_by_id(
                    conflict,
                    resolution.into(),
                    self.ctx(),
                    pool.as_mut_ptr(),
                );
                SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
            }
            if let Some(resolution) = opts.property_resolution {
                if let Some(name) = opts.property_name {
                    let name = pool.string(name.as_str())?;
                    let error = ffi::svn_client_conflict_prop_resolve_by_id(
                        conflict,
                        name,
                        resolution.into(),
                        self.ctx(),
                        pool.as_mut_ptr(),
                    );
                    SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
                }
            }
            if let Some(resolution) = opts.tree_resolution {
                let error = ffi::svn_client_conflict_tree_resolve_by_id(
                    conflict,
                    resolution.into(),
                    self.ctx(),
                    pool.as_mut_ptr(),
                );
                SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
            }
        }

        error::ok(())
    }
    pub fn conflict_get(&mut self, opts: ConflictGetOptions) -> error::Result<Conflict> {
        unsafe {
            let mut pool = apr::Pool::create();
            let mut conflict: *mut ffi::svn_client_conflict_t = std::ptr::null_mut();
            let path = pool.canonicalize_relpath(&opts.local_abspath)?;
            let error = ffi::svn_client_conflict_get(
                conflict.pointer_mut(),
                path,
                self.ctx(),
                pool.as_mut_ptr(),
                pool.as_mut_ptr(),
            );

            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;

            let conflict = Conflict::from(conflict, self.ctx())?;

            Ok(conflict)
        }
    }

    pub fn conflict_walk(
        &mut self,
        opts: ConflictWalkOptions,
    ) -> error::Result<ConflictWalkResult> {
        struct Baton {
            ctx: *mut ffi::svn_client_ctx_t,
            // #[new(default)]
            conflicts: Vec<Conflict>,
        }

        unsafe extern "C" fn conflict_walker(
            baton: *mut c_void,
            conflict: *mut ffi::svn_client_conflict_t,
            _scratch_pool: *mut ffi::apr_pool_t,
        ) -> *mut ffi::svn_error_t {
            unsafe {
                let baton = (baton as *mut Baton)
                    .as_mut()
                    .expect("Failed to cast baton to mutable reference");
                let conflicts = &mut baton.conflicts;

                match Conflict::from(conflict, baton.ctx) {
                    Ok(info) => {
                        conflicts.push(info);
                        svn_no_error()
                    }
                    Err(err) => {
                        tracing::error!("Failed to read conflict details: {err}");
                        conflict_error_to_svn(&err)
                    }
                }
            }
        }

        unsafe {
            let mut pool = apr::Pool::create();
            let local_absolute_path = pool.string(opts.local_absolute_path)?;

            let mut baton = Baton {
                ctx: self.ctx(),
                conflicts: Default::default(),
            };

            let error = ffi::svn_client_conflict_walk(
                local_absolute_path,
                opts.depth.into(),
                Some(conflict_walker),
                (&mut baton as *mut Baton).cast::<c_void>(),
                self.ctx(),
                pool.as_mut_ptr(),
            );
            SubversionError::from_nullable_ptr(error).context(builder::Subversion)?;
            Ok(ConflictWalkResult {
                conflicts: baton.conflicts,
            })
        }
    }
}
