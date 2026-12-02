/*
 * Copyright (C) Ascensio System SIA, 2009-2026
 *
 * This program is a free software product. You can redistribute it and/or
 * modify it under the terms of the GNU Affero General Public License (AGPL)
 * version 3 as published by the Free Software Foundation, together with the
 * additional terms provided in the LICENSE file.
 *
 * This program is distributed WITHOUT ANY WARRANTY; without even the implied
 * warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. For
 * details, see the GNU AGPL at: https://www.gnu.org/licenses/agpl-3.0.html
 *
 * You can contact Ascensio System SIA by email at info@onlyoffice.com
 * or by postal mail at 20A-6 Ernesta Birznieka-Upisha Street, Riga,
 * LV-1050, Latvia, European Union.
 *
 * The interactive user interfaces in modified versions of the Program
 * are required to display Appropriate Legal Notices in accordance with
 * Section 5 of the GNU AGPL version 3.
 *
 * No trademark rights are granted under this License.
 *
 * All non-code elements of the Product, including illustrations,
 * icon sets, and technical writing content, are licensed under the
 * Creative Commons Attribution-ShareAlike 4.0 International License:
 * https://creativecommons.org/licenses/by-sa/4.0/legalcode
 *
 * This license applies only to such non-code elements and does not
 * modify or replace the licensing terms applicable to the Program's
 * source code, which remains licensed under the GNU Affero General
 * Public License v3.
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

if (window.Common === undefined) {
    window.Common = {};
}

    Common.Gateway = new(function() {
        var me = this,
            $me = $(me);

        var initReceived = false;
        var openReceived = false;
        var startupAborted = false;
        var openAborted = false;
        var fullSdkLoadFailedNotified = false;

        function isFullSdkLoadFailed() {
            var editor = window.Asc && window.Asc.editor;
            return !!(editor && editor._isFullSdkLoadFailed === true);
        }

        var commandMap = {
            'init': function(data) {
                if (startupAborted || isFullSdkLoadFailed()) return;
                initReceived = true;
                $me.trigger('init', data);
            },

            'openDocument': function(data) {
                if (startupAborted || openAborted || isFullSdkLoadFailed()) return;
                openReceived = true;
                $me.trigger('opendocument', data);
            },

            'openDocumentFromBinary': function(data) {
                if (startupAborted || isFullSdkLoadFailed()) return;
                $me.trigger('opendocumentfrombinary', data);
            },

            'showMessage': function(data) {
                $me.trigger('showmessage', data);
            },

            'applyEditRights': function(data) {
                $me.trigger('applyeditrights', data);
            },

            'processRightsChange': function(data) {
                $me.trigger('processrightschange', data);
            },

            'refreshHistory': function(data) {
                $me.trigger('refreshhistory', data);
            },

            'setHistoryData': function(data) {
                $me.trigger('sethistorydata', data);
            },

            'setEmailAddresses': function(data) {
                $me.trigger('setemailaddresses', data);
            },

            'setActionLink': function (data) {
                $me.trigger('setactionlink', data.url);
            },

            'processMailMerge': function(data) {
                $me.trigger('processmailmerge', data);
            },

            'downloadAs': function(data) {
                $me.trigger('downloadas', data);
            },

            'processMouse': function(data) {
                $me.trigger('processmouse', data);
            },

            'internalCommand': function(data) {
                $me.trigger('internalcommand', data);
            },

            'resetFocus': function(data) {
                $me.trigger('resetfocus', data);
            },

            'setUsers': function(data) {
                $me.trigger('setusers', data);
            },

            'showSharingSettings': function(data) {
                $me.trigger('showsharingsettings', data);
            },

            'setSharingSettings': function(data) {
                $me.trigger('setsharingsettings', data);
            },

            'insertImage': function(data) {
                $me.trigger('insertimage', data);
            },

            'setMailMergeRecipients': function(data) {
                $me.trigger('setmailmergerecipients', data);
            },

            'setRevisedFile': function(data) {
                $me.trigger('setrevisedfile', data);
            },

            'setFavorite': function(data) {
                $me.trigger('setfavorite', data);
            },

            'requestClose': function(data) {
                $me.trigger('requestclose', data);
            },

            'blurFocus': function(data) {
                $me.trigger('blurfocus', data);
            },

            'grabFocus': function(data) {
                $me.trigger('grabfocus', data);
            },

            'setReferenceData': function(data) {
                $me.trigger('setreferencedata', data);
            },

            'refreshFile': function(data) {
                if (isFullSdkLoadFailed()) return;
                $me.trigger('refreshfile', data);
            },

            'setRequestedDocument': function(data) {
                $me.trigger('setrequesteddocument', data);
            },

            'setRequestedSpreadsheet': function(data) {
                $me.trigger('setrequestedspreadsheet', data);
            },

            'setReferenceSource': function(data) {
                $me.trigger('setreferencesource', data);
            },

            'startFilling': function(data) {
                $me.trigger('startfilling', data);
            },

            'requestRoles': function(data) {
                $me.trigger('requestroles', data);
            }
        };

        var transportReconnecting = false;
        var refreshFilePending = false;

        var _postMessage = function(msg, buffer) {
            // TODO: specify explicit origin
            if (window.parent && window.JSON) {
                msg.frameEditorId = window.frameEditorId;
                buffer ? window.parent.postMessage(msg, "*", [buffer]) : window.parent.postMessage(window.JSON.stringify(msg), "*");
            }
        };

        var _onMessage = function(msg) {
            // TODO: check message origin
            if (msg.origin !== window.parentOrigin && msg.origin !== window.location.origin && !(msg.origin==="null" && (window.parentOrigin==="file://" || window.location.origin==="file://"))) return;

            var data = msg.data;
            if (data && data.command === 'openDocumentFromBinary') {
                handler = commandMap[data.command];
                if (handler) {
                    handler.call(this, data.data);
                }
                return;
            }

            if (Object.prototype.toString.apply(data) !== '[object String]' || !window.JSON) {
                return;
            }

            var cmd, handler;

            try {
                cmd = window.JSON.parse(data)
            } catch(e) {
                cmd = '';
            }

            if (cmd) {
                handler = commandMap[cmd.command];
                if (handler) {
                    handler.call(this, cmd.data);
                }
            }
        };

        var fn = function(e) { _onMessage(e); };

        if (window.attachEvent) {
            window.attachEvent('onmessage', fn);
        } else {
            window.addEventListener('message', fn, false);
        }

        return {

            appReady: function() {
                _postMessage({ event: 'onAppReady' });
            },

            requestEditRights: function() {
                _postMessage({ event: 'onRequestEditRights' });
            },

            requestHistory: function() {
                _postMessage({ event: 'onRequestHistory' });
            },

            requestHistoryData: function(revision) {
                _postMessage({
                    event: 'onRequestHistoryData',
                    data: revision
                });
            },

            requestRestore: function(version, url, fileType) {
                _postMessage({
                    event: 'onRequestRestore',
                    data: {
                        version: version,
                        url: url,
                        fileType: fileType
                    }
                });
            },

            requestEmailAddresses: function() {
                _postMessage({ event: 'onRequestEmailAddresses' });
            },

            requestStartMailMerge: function() {
                _postMessage({event: 'onRequestStartMailMerge'});
            },

            requestHistoryClose: function(revision) {
                _postMessage({event: 'onRequestHistoryClose'});
            },

            isFullSdkLoadFailed: isFullSdkLoadFailed,

            reportError: function(code, description) {
                if (!initReceived) {
                    startupAborted = true;
                } else if (!openReceived) {
                    openAborted = true;
                }
                var fullSdkFailed = isFullSdkLoadFailed();
                if (fullSdkFailed && document.documentElement && document.documentElement.classList) {
                    document.documentElement.classList.add('sdk-load-failed');
                }
                refreshFilePending = false;
                _postMessage({
                    event: 'onError',
                    data: {
                        errorCode: code,
                        errorDescription: description
                    }
                });
                if (fullSdkFailed && !fullSdkLoadFailedNotified) {
                    fullSdkLoadFailedNotified = true;
                    try {
                        $me.trigger('fullsdkloadfailed');
                    } catch (e) {}
                }
            },

            reportWarning: function(code, description) {
                _postMessage({
                    event: 'onWarning',
                    data: {
                        warningCode: code,
                        warningDescription: description
                    }
                });
            },

            sendInfo: function(info) {
                _postMessage({
                    event: 'onInfo',
                    data: info
                });
            },

            reportTransportReconnecting: function() {
                if (!transportReconnecting) {
                    transportReconnecting = true;
                    this.sendInfo({b24TransportState: 'reconnecting'});
                }
            },

            reportTransportConnected: function() {
                if (transportReconnecting) {
                    transportReconnecting = false;
                    this.sendInfo({b24TransportState: 'connected'});
                }
            },

            setDocumentModified: function(modified) {
                _postMessage({
                    event: 'onDocumentStateChange',
                    data: modified
                });
            },

            internalMessage: function(type, data) {
                _postMessage({
                    event: 'onInternalMessage',
                    data: {
                        type: type,
                        data: data
                    }
                });
            },

            updateVersion: function() {
                refreshFilePending = false;
                _postMessage({ event: 'onOutdatedVersion' });
            },

            downloadAs: function(url, fileType) {
                _postMessage({
                    event: 'onDownloadAs',
                    data: {
                        url: url,
                        fileType: fileType
                    }
                });
            },

            requestSaveAs: function(url, title, fileType) {
                _postMessage({
                    event: 'onRequestSaveAs',
                    data: {
                        url: url,
                        title: title,
                        fileType: fileType
                    }
                });
            },

            collaborativeChanges: function() {
                _postMessage({event: 'onCollaborativeChanges'});
            },

            requestRename: function(title) {
                _postMessage({event: 'onRequestRename', data: title});
            },

            metaChange: function(meta) {
                _postMessage({event: 'onMetaChange', data: meta});
            },

            beginRefreshFile: function() {
                refreshFilePending = true;
            },

            isRefreshFilePending: function() {
                return refreshFilePending;
            },

            cancelRefreshFile: function() {
                var wasPending = refreshFilePending;
                refreshFilePending = false;
                return wasPending;
            },

            completeRefreshFile: function(info) {
                if (!refreshFilePending) {
                    return false;
                }
                refreshFilePending = false;
                if (info) {
                    this.sendInfo(info);
                }
                this.documentReady();
                return true;
            },

            documentReady: function() {
                refreshFilePending = false;
                _postMessage({ event: 'onDocumentReady' });
            },

            requestClose: function() {
                _postMessage({event: 'onRequestClose'});
            },

            requestMakeActionLink: function (config) {
                _postMessage({event:'onMakeActionLink', data: config});
            },

            requestUsers:  function (command, id, from, count, search) { // from, count, search are used for mentions
                _postMessage({event:'onRequestUsers', data: {c: command, id: id, from: from, count: count, search: search}});
            },

            requestSendNotify:  function (emails) {
                _postMessage({event:'onRequestSendNotify', data: emails});
            },

            requestInsertImage:  function (command) {
                _postMessage({event:'onRequestInsertImage', data: {c: command}});
            },

            requestMailMergeRecipients:  function () {
                _postMessage({event:'onRequestMailMergeRecipients'});
            },

            requestCompareFile:  function () {
                _postMessage({event:'onRequestCompareFile'});
            },

            requestSharingSettings:  function () {
                _postMessage({event:'onRequestSharingSettings'});
            },

            requestCreateNew:  function () {
                _postMessage({event:'onRequestCreateNew'});
            },

            requestReferenceData:  function (data) {
                _postMessage({event:'onRequestReferenceData', data: data});
            },

            requestOpen:  function (data) {
                _postMessage({event:'onRequestOpen', data: data});
            },

            requestSelectDocument:  function (command) {
                _postMessage({event:'onRequestSelectDocument', data: {c: command}});
            },

            requestSelectSpreadsheet:  function (command) {
                _postMessage({event:'onRequestSelectSpreadsheet', data: {c: command}});
            },

            requestReferenceSource:  function () {
                _postMessage({event:'onRequestReferenceSource'});
            },

            requestStartFilling:  function (roles) {
                _postMessage({
                    event:'onRequestStartFilling',
                    data: roles
                });
            },

            switchEditorType:  function (value, restart) {
                _postMessage({event:'onSwitchEditorType', data: {type: value, restart: restart}});
            },

            startFilling:  function (roles) {
                _postMessage({
                    event:'onStartFilling',
                    data: roles
                });
            },

            requestFillingStatus:  function (role) {
                _postMessage({
                    event:'onRequestFillingStatus',
                    data: role
                });
            },

            pluginsReady: function() {
                _postMessage({ event: 'onPluginsReady' });
            },

            requestRefreshFile: function() {
                refreshFilePending = false;
                _postMessage({ event: 'onRequestRefreshFile' });
            },

            userActionRequired: function() {
                _postMessage({ event: 'onUserActionRequired' });
            },

            userActionStateChanged: function(data) {
                _postMessage({
                    event: 'onUserActionStateChanged',
                    data: {
                        version: 1,
                        state: data.state,
                        requestId: data.requestId
                    }
                });
            },

            saveDocument: function(data) {
                data && _postMessage({
                    event: 'onSaveDocument',
                    data: data.buffer
                }, data.buffer);
            },

            submitForm: function() {
                _postMessage({event: 'onSubmit'});
            },

            on: function(event, handler){
                var localHandler = function(event, data){
                    handler.call(me, data)
                };

                $me.on(event, localHandler);
            }
        }

    })();
