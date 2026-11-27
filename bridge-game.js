/**
 * bridge-game.js
 * Powered by Matter.js for realistic rigid-body physics and structural stress.
 */

const BridgeGame = (function() {
    // Matter.js modules
    const Engine = Matter.Engine,
          Render = Matter.Render,
          Runner = Matter.Runner,
          Bodies = Matter.Bodies,
          Composite = Matter.Composite,
          Constraint = Matter.Constraint,
          Vector = Matter.Vector,
          Events = Matter.Events;

    const canvas = document.getElementById('bridgeCanvas');
    const ctx = canvas.getContext('2d');

    // Game State
    let engine = null;
    let runner = null;
    let mode = 'BUILD'; // 'BUILD' or 'SIM'
    let budget = 0;
    let currentMapIdx = 0;
    let selectedMat = 'road';
    
    // Build Data
    let nodes = [];
    let beams = [];
    
    // Interaction
    let dragStart = null;
    let mousePos = {x:0, y:0};

    // Material properties
    const MATS = {
        road:  { cost: 20, weight: 0.05, stiffness: 0.9, strength: 1.5, color: '#4b5563', thick: 8 },
        wood:  { cost: 10, weight: 0.01, stiffness: 0.7, strength: 0.4, color: '#b45309', thick: 4 },
        steel: { cost: 35, weight: 0.08, stiffness: 0.95, strength: 3.0, color: '#9ca3af', thick: 6 }
    };

    const MAPS = [
        { name: "The Gap (Light Delivery)", bgt: 550, vehicle: 'van', anchors: [[200, 240], [750, 240], [200, 320], [750, 320]] },
        { name: "Canyon (Heavy Transport)", bgt: 1100, vehicle: 'truck', anchors: [[150, 200], [800, 200], [150, 300], [800, 300], [475, 420]] }
    ];

    function initMap() {
        mode = 'BUILD';
        const m = MAPS[currentMapIdx];
        budget = m.bgt;
        
        nodes = m.anchors.map((a, i) => ({ id: i, x: a[0], y: a[1], fixed: true }));
        beams = [];
        
        updateUI();
        if(engine) { Runner.stop(runner); Engine.clear(engine); }
    }

    function updateUI() {
        document.getElementById('bridgeLevelName').innerText = MAPS[currentMapIdx].name;
        document.getElementById('bridgeBudget').innerText = `$${Math.max(0, budget)}`;
        document.getElementById('bridgeStatus').innerText = mode === 'BUILD' ? "BUILD MODE" : "SIMULATING...";
        document.getElementById('simBtn').innerText = mode === 'BUILD' ? "▶ Launch Payload" : "■ Stop & Edit";
        document.querySelectorAll('.mat-btn').forEach(b => b.classList.remove('active'));
        document.getElementById('mat-' + selectedMat).classList.add('active');
    }

    // Canvas Interaction (Build Mode)
    canvas.addEventListener('pointerdown', e => {
        if (mode !== 'BUILD') return;
        const r = canvas.getBoundingClientRect();
        const x = (e.clientX - r.left) * (canvas.width / r.width);
        const y = (e.clientY - r.top) * (canvas.height / r.height);
        mousePos = {x, y};
        dragStart = nodes.find(n => Math.hypot(n.x - x, n.y - y) < 25);
    });

    canvas.addEventListener('pointermove', e => {
        const r = canvas.getBoundingClientRect();
        mousePos = { x: (e.clientX - r.left)*(canvas.width/r.width), y: (e.clientY - r.top)*(canvas.height/r.height) };
    });

    canvas.addEventListener('pointerup', e => {
        if (mode !== 'BUILD' || !dragStart) return;
        
        const dist = Math.hypot(mousePos.x - dragStart.x, mousePos.y - dragStart.y);
        if (dist > 25) {
            let endNode = nodes.find(n => Math.hypot(n.x - mousePos.x, n.y - mousePos.y) < 25);
            let isNew = false;
            
            if (!endNode) {
                // Max beam length restriction
                let clamped = Math.min(dist, 140);
                let ang = Math.atan2(mousePos.y - dragStart.y, mousePos.x - dragStart.x);
                endNode = { id: nodes.length, x: dragStart.x + Math.cos(ang)*clamped, y: dragStart.y + Math.sin(ang)*clamped, fixed: false };
                isNew = true;
            }

            let len = Math.hypot(endNode.x - dragStart.x, endNode.y - dragStart.y);
            let cost = Math.round((len/20) * (MATS[selectedMat].cost/10));

            // Prevent duplicate beams between same nodes
            const exists = beams.some(b => (b.n1 === dragStart && b.n2 === endNode) || (b.n1 === endNode && b.n2 === dragStart));

            if (budget >= cost && !exists && dragStart !== endNode) {
                if (isNew) nodes.push(endNode);
                beams.push({ n1: dragStart, n2: endNode, type: selectedMat, len: len });
                budget -= cost;
                updateUI();
            }
        }
        dragStart = null;
    });

    // Launch Simulation
    function toggleSim() {
        if (mode === 'BUILD') {
            mode = 'SIM';
            updateUI();
            startMatterEngine();
        } else {
            // Stop and return to build
            mode = 'BUILD';
            Runner.stop(runner);
            Engine.clear(engine);
            updateUI();
        }
    }

    // Build the Matter.js World
    function startMatterEngine() {
        engine = Engine.create();
        engine.gravity.y = 1.0;
        
        let physNodes = {}; // map of id -> Matter.Body
        let physBeams = []; // map of beam -> constraints for breaking logic

        // 1. Create Physical Nodes (Joints)
        nodes.forEach(n => {
            let body = Bodies.circle(n.x, n.y, 4, {
                isStatic: n.fixed,
                collisionFilter: { group: -1 }, // Nodes don't collide with anything
                render: { visible: false }
            });
            physNodes[n.id] = body;
            Composite.add(engine.world, body);
        });

        // 2. Create Physical Beams
        beams.forEach(b => {
            const nodeA = physNodes[b.n1.id];
            const nodeB = physNodes[b.n2.id];
            const mat = MATS[b.type];

            // The beam itself is a rectangle body
            const cx = (nodeA.position.x + nodeB.position.x) / 2;
            const cy = (nodeA.position.y + nodeB.position.y) / 2;
            const angle = Math.atan2(nodeB.position.y - nodeA.position.y, nodeB.position.x - nodeA.position.x);

            // ONLY road collides with the vehicle wheels (Category 0x0002)
            const collMask = b.type === 'road' ? 0x0002 : 0x0000;

            const beamBody = Bodies.rectangle(cx, cy, b.len, mat.thick, {
                angle: angle,
                density: mat.weight,
                friction: 0.8,
                collisionFilter: { category: 0x0004, mask: collMask },
                plugin: { bridgeBeam: true, origData: b } // Tag for custom rendering
            });

            // Pin the ends of the rectangle to the nodes using 2 Constraints
            const halfLen = b.len / 2;
            const c1 = Constraint.create({
                bodyA: nodeA, bodyB: beamBody,
                pointB: { x: -halfLen, y: 0 },
                stiffness: mat.stiffness, length: 0,
                render: { visible: false }
            });
            const c2 = Constraint.create({
                bodyA: nodeB, bodyB: beamBody,
                pointB: { x: halfLen, y: 0 },
                stiffness: mat.stiffness, length: 0,
                render: { visible: false }
            });

            Composite.add(engine.world, [beamBody, c1, c2]);
            physBeams.push({ body: beamBody, c1: c1, c2: c2, strength: mat.strength, original: b });
        });

        // 3. Spawn Vehicle (Chassis + 2 Wheels with suspension)
        const isTruck = MAPS[currentMapIdx].vehicle === 'truck';
        const startX = nodes[0].x - 50;
        const startY = nodes[0].y - 40;
        
        const carMass = isTruck ? 30 : 15;
        const chassis = Bodies.rectangle(startX, startY, isTruck ? 80 : 60, 20, { 
            density: carMass / 1000, 
            collisionFilter: { group: -1 } 
        });
        
        const wheelA = Bodies.circle(startX - (isTruck?30:20), startY + 15, 12, { friction: 0.9, density: 0.05, collisionFilter: { category: 0x0002, mask: 0x0004 }});
        const wheelB = Bodies.circle(startX + (isTruck?30:20), startY + 15, 12, { friction: 0.9, density: 0.05, collisionFilter: { category: 0x0002, mask: 0x0004 }});

        const susA = Constraint.create({ bodyA: chassis, bodyB: wheelA, pointA: {x: -(isTruck?30:20), y: 15}, stiffness: 0.2, damping: 0.1, length: 5 });
        const susB = Constraint.create({ bodyA: chassis, bodyB: wheelB, pointA: {x:  (isTruck?30:20), y: 15}, stiffness: 0.2, damping: 0.1, length: 5 });

        Composite.add(engine.world, [chassis, wheelA, wheelB, susA, susB]);

        // Breakage Logic & Vehicle Drive
        Events.on(engine, 'beforeUpdate', function() {
            // Apply drive torque to wheels
            if (chassis.position.x < MAPS[currentMapIdx].anchors[1][0] + 20) {
                Matter.Body.setAngularVelocity(wheelA, 0.25);
                Matter.Body.setAngularVelocity(wheelB, 0.25);
            } else {
                document.getElementById('bridgeStatus').innerText = "SUCCESS: Payload Delivered!";
                document.getElementById('bridgeStatus').style.color = "var(--accent)";
            }

            if (chassis.position.y > 600) {
                document.getElementById('bridgeStatus').innerText = "FAILED: Payload Lost";
                document.getElementById('bridgeStatus').style.color = "var(--danger)";
            }

            // Check for structural failure
            physBeams.forEach(pb => {
                if (pb.broken) return;
                
                // Estimate tension by measuring the distance between the anchor node and the beam's attachment point
                const getStretch = (c) => {
                    const pBody = Vector.add(c.bodyB.position, Vector.rotate(c.pointB, c.bodyB.angle));
                    return Vector.magnitude(Vector.sub(c.bodyA.position, pBody));
                };

                const stretch = Math.max(getStretch(pb.c1), getStretch(pb.c2));
                
                // If it stretches beyond its material strength, snap it
                if (stretch > pb.strength) {
                    pb.broken = true;
                    Composite.remove(engine.world, pb.c1);
                    Composite.remove(engine.world, pb.c2);
                    pb.original.broken = true; // Mark for red drawing
                }
            });
        });

        runner = Runner.create();
        Runner.run(runner, engine);
    }

    // Custom Canvas Render Loop (Runs 60fps)
    function renderLoop() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Draw Blueprint Grid
        ctx.strokeStyle = "rgba(255,255,255,0.03)";
        ctx.lineWidth = 1;
        for(let x=0; x<canvas.width; x+=20) { ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,canvas.height); ctx.stroke(); }
        for(let y=0; y<canvas.height; y+=20) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(canvas.width,y); ctx.stroke(); }

        // Draw Terrain (Static Rects based on anchors)
        const m = MAPS[currentMapIdx];
        ctx.fillStyle = "#1e1e24";
        ctx.fillRect(0, m.anchors[0][1], m.anchors[0][0], canvas.height); // Left Cliff
        ctx.fillRect(m.anchors[1][0], m.anchors[1][1], canvas.width, canvas.height); // Right Cliff

        if (mode === 'BUILD') {
            // Draw Drag Preview
            if (dragStart) {
                ctx.beginPath(); ctx.moveTo(dragStart.x, dragStart.y); ctx.lineTo(mousePos.x, mousePos.y);
                ctx.strokeStyle = MATS[selectedMat].color; ctx.setLineDash([5,5]); ctx.lineWidth = MATS[selectedMat].thick;
                ctx.stroke(); ctx.setLineDash([]);
            }

            // Draw Beams
            beams.forEach(b => {
                ctx.beginPath(); ctx.moveTo(b.n1.x, b.n1.y); ctx.lineTo(b.n2.x, b.n2.y);
                ctx.strokeStyle = MATS[b.type].color; ctx.lineWidth = MATS[b.type].thick; ctx.stroke();
            });

            // Draw Nodes
            nodes.forEach(n => {
                ctx.beginPath(); ctx.arc(n.x, n.y, n.fixed ? 6 : 4, 0, Math.PI*2);
                ctx.fillStyle = n.fixed ? '#fff' : '#fcd34d'; ctx.fill();
            });
        } else if (engine) {
            // SIMULATION RENDER: Read directly from Matter.js bodies
            const bodies = Composite.allBodies(engine.world);
            
            // Draw Beams
            bodies.forEach(b => {
                if (b.plugin && b.plugin.bridgeBeam) {
                    const orig = b.plugin.origData;
                    ctx.save();
                    ctx.translate(b.position.x, b.position.y);
                    ctx.rotate(b.angle);
                    ctx.fillStyle = orig.broken ? '#ef4444' : MATS[orig.type].color;
                    ctx.fillRect(-orig.len/2, -MATS[orig.type].thick/2, orig.len, MATS[orig.type].thick);
                    ctx.restore();
                }
            });

            // Draw Vehicle
            bodies.forEach(b => {
                if (!b.plugin || !b.plugin.bridgeBeam) {
                    if (b.circleRadius) {
                        // Wheel
                        ctx.beginPath(); ctx.arc(b.position.x, b.position.y, b.circleRadius, 0, Math.PI*2);
                        ctx.fillStyle = '#111'; ctx.fill(); ctx.strokeStyle = '#333'; ctx.lineWidth = 2; ctx.stroke();
                        // Spoke to see rotation
                        ctx.beginPath(); ctx.moveTo(b.position.x, b.position.y);
                        ctx.lineTo(b.position.x + Math.cos(b.angle)*b.circleRadius, b.position.y + Math.sin(b.angle)*b.circleRadius);
                        ctx.strokeStyle = '#666'; ctx.stroke();
                    } else if (b.collisionFilter.group === -1 && !b.isStatic && !b.circleRadius) {
                        // Chassis (Nodes are invisible in sim)
                        if (b.area > 50) { // filter out nodes
                            ctx.save();
                            ctx.translate(b.position.x, b.position.y);
                            ctx.rotate(b.angle);
                            ctx.fillStyle = '#10b981';
                            ctx.fillRect(-b.bounds.max.x + b.position.x, -b.bounds.max.y + b.position.y, (b.bounds.max.x - b.bounds.min.x), (b.bounds.max.y - b.bounds.min.y));
                            ctx.restore();
                        }
                    }
                }
            });
        }

        requestAnimationFrame(renderLoop);
    }

    // Initialize
    initMap();
    renderLoop();

    return {
        setMaterial: setMaterial,
        toggleSim: toggleSim,
        clear: initMap,
        nextMap: () => { currentMapIdx = (currentMapIdx + 1) % MAPS.length; initMap(); }
    };
})();