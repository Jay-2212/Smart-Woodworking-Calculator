/**
 * Simple React-compatible library
 * This provides the essential React API for this application.
 *
 * Rendering model:
 * 1. Every render builds a complete fresh DOM tree with createDOMElement(), so
 *    component call order, hook order and effect order are always the same.
 * 2. The fresh tree is then reconciled ("morphed") into the live DOM. Live nodes
 *    that match are kept and updated in place, so a focused input keeps focus,
 *    its caret and any partially typed text (for example "20." or "-"), and
 *    nodes added by other code (the 3D preview canvas) stay attached.
 * 3. If the morph fails for any reason the next render replaces the whole tree,
 *    which is how this renderer worked before.
 * 4. setState calls are coalesced into one render per task.
 */
(function(global) {
    'use strict';

    // Store the root component and container
    let rootContainer = null;
    let rootComponent = null;
    
    // Component-scoped hook storage
    let componentStack = [];      // Stack of component IDs during render
    let hookStates = {};          // Map: componentId -> { states: [], refs: [], effectDeps: [], memos: [] }
    let hookIndex = 0;            // Current hook index within a component
    let componentCounter = 0;     // Counter to generate unique component IDs
    let componentIdMap = new WeakMap(); // Map function -> stable ID
    
    let effectsQueue = [];
    let isRendering = false;

    // Render scheduling (coalescing) and morph bookkeeping.
    let renderScheduled = false;  // a rerender is queued but has not started yet
    let forceReplace = false;     // next render replaces the whole tree (morph fallback)
    const renderedNodes = new WeakSet(); // every node created by createDOMElement
    const nodeHandlers = new WeakMap();  // element -> { eventName: handler }
    const nodeRefs = new WeakMap();      // element -> [ref objects pointing at it]

    // Get or create a stable ID for a component function
    function getComponentId(type) {
        if (!componentIdMap.has(type)) {
            componentIdMap.set(type, `comp_${componentCounter++}`);
        }
        return componentIdMap.get(type);
    }
    
    // Get current component's hook storage
    function getCurrentHookStorage() {
        const componentId = componentStack[componentStack.length - 1];
        if (!componentId) return null;
        if (!hookStates[componentId]) {
            hookStates[componentId] = { states: [], refs: [], effectDeps: [], memos: [] };
        }
        return hookStates[componentId];
    }

    // Create a simple VNode structure
    function createElement(type, props, ...children) {
        const flatChildren = children.flat(Infinity).filter(c => c != null && c !== false && c !== '');
        return {
            type,
            props: props || {},
            children: flatChildren
        };
    }

    function createTextNode(text) {
        const node = document.createTextNode(text);
        renderedNodes.add(node);
        return node;
    }

    // Convert VNode to real DOM
    function createDOMElement(vnode) {
        if (vnode == null || vnode === false || vnode === '') {
            return createTextNode('');
        }

        if (typeof vnode === 'string' || typeof vnode === 'number') {
            return createTextNode(String(vnode));
        }

        if (Array.isArray(vnode)) {
            const fragment = document.createDocumentFragment();
            vnode.forEach(child => {
                const childDOM = createDOMElement(child);
                if (childDOM) fragment.appendChild(childDOM);
            });
            return fragment;
        }

        const { type, props, children } = vnode;

        // Handle component functions
        if (typeof type === 'function') {
            const componentId = getComponentId(type);
            componentStack.push(componentId);
            hookIndex = 0;
            
            const componentProps = { ...props, children };
            let componentVNode;
            
            try {
                // Handle class components
                if (type.prototype && type.prototype.render) {
                    const instance = new type(componentProps);
                    componentVNode = instance.render();
                } else {
                    // Handle function components
                    componentVNode = type(componentProps);
                }
            } finally {
                componentStack.pop();
            }
            
            return createDOMElement(componentVNode);
        }

        // Create DOM element
        const element = document.createElement(type);
        renderedNodes.add(element);
        let pendingSelectValue;

        // Set props
        Object.keys(props).forEach(name => {
            if (name === 'children') return;
            
            if (name === 'className') {
                element.className = props[name];
            } else if (name === 'style' && typeof props[name] === 'object') {
                Object.assign(element.style, props[name]);
            } else if (name.startsWith('on')) {
                const eventName = name.substring(2).toLowerCase();
                element.addEventListener(eventName, props[name]);
                const handlers = nodeHandlers.get(element) || {};
                handlers[eventName] = props[name];
                nodeHandlers.set(element, handlers);
            } else if (name === 'ref') {
                if (props[name]) {
                    props[name].current = element;
                    const refs = nodeRefs.get(element) || [];
                    refs.push(props[name]);
                    nodeRefs.set(element, refs);
                }
            } else if (name === 'dangerouslySetInnerHTML') {
                element.innerHTML = props[name].__html;
            } else if (name === 'value') {
                if (type === 'select') {
                    pendingSelectValue = props[name];
                } else {
                    element.value = props[name];
                }
            } else if (name === 'checked') {
                element.checked = props[name];
            } else {
                element.setAttribute(name, props[name]);
            }
        });

        // Append children
        children.forEach(child => {
            const childElement = createDOMElement(child);
            if (childElement) {
                element.appendChild(childElement);
            }
        });

        if (type === 'select' && pendingSelectValue !== undefined) {
            element.value = pendingSelectValue;
        }

        return element;
    }

    // ============================================================
    // MORPH: reconcile a freshly built tree into the live DOM
    // ============================================================

    // Children are matched by tag + id / aria-label / data-testid when present,
    // otherwise by tag + position among the unkeyed siblings with that tag.
    function nodeKey(node) {
        if (node.nodeType !== 1) return null;
        const id = node.getAttribute('id') || node.getAttribute('aria-label') || node.getAttribute('data-testid');
        return id ? `${node.nodeName}#${id}` : null;
    }

    function syncAttributes(live, fresh) {
        const freshAttributes = fresh.attributes;
        for (let i = 0; i < freshAttributes.length; i++) {
            const { name, value } = freshAttributes[i];
            if (live.getAttribute(name) !== value) live.setAttribute(name, value);
        }
        const liveAttributes = Array.from(live.attributes);
        liveAttributes.forEach(({ name }) => {
            if (!fresh.hasAttribute(name)) live.removeAttribute(name);
        });
    }

    // Swap the fresh node's handlers onto the surviving live node. Handlers close
    // over the current render's state, so stale ones must never be kept.
    function syncHandlers(live, fresh) {
        const oldHandlers = nodeHandlers.get(live);
        const newHandlers = nodeHandlers.get(fresh);
        if (oldHandlers) {
            Object.keys(oldHandlers).forEach(eventName => live.removeEventListener(eventName, oldHandlers[eventName]));
        }
        if (newHandlers) {
            Object.keys(newHandlers).forEach(eventName => live.addEventListener(eventName, newHandlers[eventName]));
            nodeHandlers.set(live, newHandlers);
        } else {
            nodeHandlers.delete(live);
        }
    }

    // Refs were pointed at the fresh node during createDOMElement; point them at
    // the live node that remains in the document.
    function syncRefs(live, fresh) {
        const refs = nodeRefs.get(fresh);
        if (refs) {
            refs.forEach(ref => { ref.current = live; });
            nodeRefs.set(live, refs);
        } else {
            nodeRefs.delete(live);
        }
    }

    function isFocused(node) {
        return node.ownerDocument && node.ownerDocument.activeElement === node;
    }

    // Form values are properties, not attributes. A focused input keeps what the
    // user is typing when it represents the same number as the new state
    // ("20." vs 20, "12.50" vs 12.5) or is still an incomplete entry ("-", "1e").
    function syncFormValue(live, fresh) {
        const tag = live.nodeName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
            const next = fresh.value;
            if (live.value === next) {
                // nothing to do
            } else if (isFocused(live) && (
                (live.validity && live.validity.badInput) ||
                (live.value !== '' && next !== '' && Number(live.value) === Number(next))
            )) {
                // keep the user's in-progress text
            } else {
                live.value = next;
            }
            if (live.checked !== fresh.checked) live.checked = fresh.checked;
        } else if (tag === 'SELECT') {
            if (live.value !== fresh.value) live.value = fresh.value;
        }
    }

    function nextRendered(node) {
        while (node && !renderedNodes.has(node)) node = node.nextSibling;
        return node;
    }

    function morphChildren(liveParent, freshParent) {
        const freshChildren = Array.from(freshParent.childNodes);
        // Nodes not created by this renderer (for example the preview canvas) are
        // ignored: never matched, moved or removed.
        const liveChildren = Array.from(liveParent.childNodes).filter(node => renderedNodes.has(node));

        const keyed = new Map();
        const unkeyed = new Map();
        liveChildren.forEach(node => {
            const key = nodeKey(node);
            const map = key ? keyed : unkeyed;
            const bucket = key || node.nodeName;
            if (!map.has(bucket)) map.set(bucket, []);
            map.get(bucket).push(node);
        });

        const used = new Set();
        const targets = freshChildren.map(fresh => {
            const key = nodeKey(fresh);
            const list = key ? keyed.get(key) : unkeyed.get(fresh.nodeName);
            const candidate = list && list.length ? list.shift() : null;
            if (!candidate) return fresh;
            const result = morphNode(candidate, fresh);
            if (result === candidate) used.add(candidate);
            return result;
        });

        liveChildren.forEach(node => {
            if (!used.has(node)) liveParent.removeChild(node);
        });

        let cursor = nextRendered(liveParent.firstChild);
        targets.forEach(target => {
            if (target === cursor) {
                cursor = nextRendered(cursor.nextSibling);
            } else if (cursor) {
                liveParent.insertBefore(target, cursor);
            } else {
                liveParent.appendChild(target);
            }
        });
    }

    // Returns the node that should occupy the live position: the updated live
    // node when it matches, otherwise the fresh node (subtree replacement).
    function morphNode(live, fresh) {
        if (live.nodeType !== fresh.nodeType || live.nodeName !== fresh.nodeName) {
            return fresh;
        }
        if (live.nodeType === 3) {
            if (live.nodeValue !== fresh.nodeValue) live.nodeValue = fresh.nodeValue;
            return live;
        }
        if (live.nodeType !== 1) return fresh;

        syncAttributes(live, fresh);
        syncHandlers(live, fresh);
        syncRefs(live, fresh);
        morphChildren(live, fresh);
        syncFormValue(live, fresh);
        return live;
    }

    // Optional test oracle (window.__RS_VERIFY__ = true): the live tree must
    // equal the fresh tree, ignoring form values and nodes added by other code.
    function sameTree(live, fresh) {
        if (live.nodeType !== fresh.nodeType || live.nodeName !== fresh.nodeName) return false;
        if (live.nodeType === 3) return live.nodeValue === fresh.nodeValue;
        if (live.attributes.length !== fresh.attributes.length) return false;
        for (let i = 0; i < fresh.attributes.length; i++) {
            const { name, value } = fresh.attributes[i];
            if (live.getAttribute(name) !== value) return false;
        }
        const liveChildren = Array.from(live.childNodes).filter(node => renderedNodes.has(node));
        const freshChildren = Array.from(fresh.childNodes);
        if (liveChildren.length !== freshChildren.length) return false;
        return liveChildren.every((child, index) => sameTree(child, freshChildren[index]));
    }

    function commit(newDOM) {
        const liveRoot = nextRendered(rootContainer.firstChild);
        if (forceReplace || !liveRoot || newDOM.nodeType === 11) {
            forceReplace = false;
            replaceRoot(newDOM);
            return;
        }
        try {
            const reference = global.__RS_VERIFY__ ? newDOM.cloneNode(true) : null;
            const result = morphNode(liveRoot, newDOM);
            if (result !== liveRoot) rootContainer.replaceChild(result, liveRoot);
            if (reference && !sameTree(result, reference)) {
                console.error('react-simple: morph result differs from the fresh render');
            }
        } catch (error) {
            // Recover on the next tick with a full replacement, as before.
            console.warn('react-simple: morph failed, replacing the tree', error);
            forceReplace = true;
            scheduleRender();
        }
    }

    function replaceRoot(newDOM) {
        // Supported in Chrome 86+, Firefox 78+, Safari 14+ (2020-2021)
        if (rootContainer.replaceChildren) {
            rootContainer.replaceChildren(newDOM);
        } else {
            // Fallback for older browsers (IE, older Safari/Chrome)
            rootContainer.innerHTML = '';
            rootContainer.appendChild(newDOM);
        }
    }

    // Re-render the app
    function rerender() {
        if (isRendering || !rootContainer || !rootComponent) return;
        
        isRendering = true;
        effectsQueue = [];
        
        try {
            const vnode = createElement(rootComponent);
            const newDOM = createDOMElement(vnode);
            
            commit(newDOM);
            
            // Run effects after DOM is updated. One failing effect must not stop
            // the others (the calculator must keep updating if the preview fails).
            effectsQueue.forEach(effect => {
                try {
                    effect();
                } catch (error) {
                    console.warn('react-simple: effect failed', error);
                }
            });
        } finally {
            isRendering = false;
        }
    }

    // One queued render per task, however many setState calls happen.
    function scheduleRender() {
        if (renderScheduled) return;
        renderScheduled = true;
        setTimeout(() => {
            renderScheduled = false;
            rerender();
        }, 0);
    }

    function hasPendingRender() {
        return renderScheduled;
    }

    // useState implementation - component scoped
    function useState(initialValue) {
        const storage = getCurrentHookStorage();
        if (!storage) {
            console.error('useState called outside of component render');
            return [initialValue, () => {}];
        }
        
        const currentIndex = hookIndex++;
        
        if (storage.states[currentIndex] === undefined) {
            storage.states[currentIndex] = typeof initialValue === 'function' ? initialValue() : initialValue;
        }

        const setState = (newValue) => {
            const nextValue = typeof newValue === 'function' 
                ? newValue(storage.states[currentIndex]) 
                : newValue;
            
            if (storage.states[currentIndex] !== nextValue) {
                storage.states[currentIndex] = nextValue;
                scheduleRender();
            }
        };

        return [storage.states[currentIndex], setState];
    }

    // useEffect implementation - component scoped
    function useEffect(callback, deps) {
        const storage = getCurrentHookStorage();
        if (!storage) {
            console.error('useEffect called outside of component render');
            return;
        }
        
        const currentIndex = hookIndex++;
        const prevDeps = storage.effectDeps[currentIndex];
        
        const hasChanged = !prevDeps || !deps || 
            deps.some((dep, i) => dep !== prevDeps[i]);

        if (hasChanged) {
            storage.effectDeps[currentIndex] = deps ? [...deps] : undefined;
            effectsQueue.push(callback);
        }
    }

    // useRef implementation - component scoped
    function useRef(initialValue) {
        const storage = getCurrentHookStorage();
        if (!storage) {
            console.error('useRef called outside of component render');
            return { current: initialValue };
        }
        
        const currentIndex = hookIndex++;
        
        if (!storage.refs[currentIndex]) {
            storage.refs[currentIndex] = { current: initialValue };
        }
        
        return storage.refs[currentIndex];
    }

    // useMemo implementation - component scoped
    function useMemo(factory, deps) {
        const storage = getCurrentHookStorage();
        if (!storage) {
            console.error('useMemo called outside of component render');
            return factory();
        }
        
        const currentIndex = hookIndex++;
        
        if (!storage.memos[currentIndex]) {
            storage.memos[currentIndex] = { value: undefined, deps: undefined };
        }
        
        const memo = storage.memos[currentIndex];
        const hasChanged = !memo.deps || !deps || 
            deps.some((dep, i) => dep !== memo.deps[i]);

        if (hasChanged) {
            memo.value = factory();
            memo.deps = deps ? [...deps] : undefined;
        }

        return memo.value;
    }

    // Component class
    class Component {
        constructor(props) {
            this.props = props;
            this.state = {};
        }

        setState(update) {
            this.state = { ...this.state, ...update };
            rerender();
        }

        render() {
            return null;
        }
    }

    // Render function
    function render(vnode, container) {
        rootContainer = container;
        rootComponent = vnode.type;
        rerender();
    }

    // Export API
    global.React = {
        createElement,
        useState,
        useEffect,
        useRef,
        useMemo,
        Component,
        hasPendingRender
    };

    global.ReactDOM = {
        render
    };

})(window);
