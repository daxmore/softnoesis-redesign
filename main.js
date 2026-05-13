/**
 * SpecularBand Effect
 * Ported from OGL Svelte implementation to raw JS
 */
class SpecularBand {
    constructor(options) {
        this.container = options.container;
        if (!this.container) return;

        this.color = options.color || "#136995";
        this.backgroundColor = options.backgroundColor || "#ffffff";
        this.speed = options.speed || 1.0;
        this.distortion = options.distortion || 0.2;
        this.hueShift = options.hueShift || 30.0;
        this.intensity = options.intensity || 1.0;

        this.init();
    }

    // Simple Color Helper
    hexToRgb(hex) {
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? [
            parseInt(result[1], 16) / 255,
            parseInt(result[2], 16) / 255,
            parseInt(result[3], 16) / 255
        ] : [0, 0, 0];
    }

    srgbToLinear(c) {
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    toLinearRgb(hex) {
        const rgb = this.hexToRgb(hex);
        return [this.srgbToLinear(rgb[0]), this.srgbToLinear(rgb[1]), this.srgbToLinear(rgb[2])];
    }

    init() {
        const { Renderer, Camera, Transform, Program, Mesh, Triangle, Vec2, Vec3 } = ogl;

        this.renderer = new Renderer({
            alpha: true,
            dpr: window.devicePixelRatio || 1,
        });

        this.gl = this.renderer.gl;
        this.container.appendChild(this.gl.canvas);

        this.gl.clearColor(0, 0, 0, 0);

        this.camera = new Camera(this.gl);
        this.camera.position.z = 1;

        this.scene = new Transform();
        this.geometry = new Triangle(this.gl);

        const linearColor = this.toLinearRgb(this.color);
        const linearBg = this.toLinearRgb(this.backgroundColor);

        this.uniforms = {
            uTime: { value: 0 },
            uResolution: { value: new Vec2(window.innerWidth, window.innerHeight) },
            uColor: { value: new Vec3(...linearColor) },
            uBackgroundColor: { value: new Vec3(...linearBg) },
            uSpeed: { value: this.speed },
            uDistortion: { value: this.distortion },
            uHueShift: { value: this.hueShift },
            uIntensity: { value: this.intensity },
        };

        const vertex = `
            attribute vec2 uv;
            attribute vec2 position;
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = vec4(position, 0.0, 1.0);
            }
        `;

        const fragment = `
            precision highp float;
            varying vec2 vUv;
            uniform float uTime;
            uniform vec2 uResolution;
            uniform vec3 uColor;
            uniform vec3 uBackgroundColor;
            uniform float uSpeed;
            uniform float uDistortion;
            uniform float uHueShift;
            uniform float uIntensity;

            mat3 hueRot(float a) {
                float c = cos(a), s = sin(a), t = 1.0 - c;
                return mat3(
                    t*.333+c,    t*.333-s*.577, t*.333+s*.577,
                    t*.333+s*.577, t*.333+c,   t*.333-s*.577,
                    t*.333-s*.577, t*.333+s*.577, t*.333+c
                );
            }

            float colorLuma(vec3 c) {
                return dot(c, vec3(0.2126, 0.7152, 0.0722));
            }

            vec3 hueFromColor(vec3 c, vec3 fallback) {
                float m = max(max(c.r, c.g), c.b);
                if (m < 1e-5) return fallback;
                return clamp(c / m, 0.0, 1.0);
            }

            vec3 blendAdaptive(vec3 bg, vec3 effect, float softness) {
                float bgLum = colorLuma(bg);
                float lightBg = smoothstep(0.45, 0.95, bgLum);
                float edge = clamp(softness, 0.0, 1.0);
                vec3 additive = bg + effect;
                vec3 effectHue = hueFromColor(effect, vec3(1.0));
                vec3 tintTarget = mix(bg, effectHue, 0.9);
                vec3 tint = mix(bg, tintTarget, edge);
                return mix(additive, tint, lightBg);
            }

            vec3 linearToSrgb(vec3 color) {
                vec3 safe = max(color, vec3(0.0));
                vec3 low = safe * 12.92;
                vec3 high = 1.055 * pow(safe, vec3(1.0 / 2.4)) - 0.055;
                vec3 cutoff = step(vec3(0.0031308), safe);
                return mix(low, high, cutoff);
            }

            void main() {
                vec2 uv = vUv;
                vec2 u = (uv * 2.0 - 1.0);
                u.x *= uResolution.x / uResolution.y;

                float time = uTime * uSpeed;
                u /= 0.5 + uDistortion * dot(u, u);
                u += 0.2 * cos(time) - 7.56;

                vec3 baseColor = uColor;
                vec3 palette[3];
                palette[0] = baseColor;
                palette[1] = hueRot(radians(uHueShift)) * baseColor;
                palette[2] = hueRot(radians(-uHueShift)) * baseColor;

                vec3 col = vec3(0.0);
                float edgeField = 0.0;
                for(int i = 0; i < 3; i++) {
                    vec2 uv_loop = sin(1.5 * u.yx + 2.0 * cos(u -= 0.01));
                    float val = 1.0 - exp(-6.0 / exp(6.0 * length(uv_loop + sin(5.0 * uv_loop.y - 3.0 * time) / 4.0)));
                    val = pow(clamp(val, 0.0, 1.0), 1.4);
                    edgeField += val;
                    col += val * palette[i];
                }

                vec3 bands = col * uIntensity;
                float softMask = 1.0 - exp(-0.85 * edgeField * uIntensity);
                vec3 rgb = blendAdaptive(uBackgroundColor, bands, softMask);
                
                rgb = linearToSrgb(rgb);
                gl_FragColor = vec4(rgb, 1.0);
            }
        `;

        this.program = new Program(this.gl, {
            vertex,
            fragment,
            uniforms: this.uniforms,
            depthTest: false,
            depthWrite: false,
        });

        this.mesh = new Mesh(this.gl, { geometry: this.geometry, program: this.program });
        this.mesh.setParent(this.scene);

        this.resize();
        window.addEventListener('resize', () => this.resize(), false);

        requestAnimationFrame((t) => this.update(t));
    }

    resize() {
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        this.renderer.setSize(width, height);
        this.uniforms.uResolution.value.set(width, height);
    }

    update(t) {
        this.uniforms.uTime.value = t * 0.001;
        this.renderer.render({ scene: this.scene, camera: this.camera });
        requestAnimationFrame((t) => this.update(t));
    }
}

document.addEventListener("DOMContentLoaded", () => {
    // Initialize SpecularBand Background
    const sbContainer = document.getElementById('specular-band-container');
    if (sbContainer && typeof ogl !== 'undefined') {
        new SpecularBand({
            container: sbContainer,
            color: '#136995',
            backgroundColor: '#ffffff',
            speed: 0.6,
            distortion: 0.15,
            hueShift: 20,
            intensity: 1.1
        });
    }

    // Register GSAP Plugins
    if (typeof gsap !== 'undefined') {
        gsap.registerPlugin(ScrollTrigger);
    }

    // --- Mobile Menu Toggle ---
    let menuOpen = false;
    window.toggleMenu = function() {
        menuOpen = !menuOpen;
        const menu = document.getElementById('mobileMenu');
        const bar1 = document.getElementById('bar1');
        const bar2 = document.getElementById('bar2');
        const bar3 = document.getElementById('bar3');
        if (menu) {
            menu.classList.toggle('hidden', !menuOpen);
            menu.classList.toggle('flex', menuOpen);
        }
        if (bar1 && bar2 && bar3) {
            if (menuOpen) {
                bar1.style.transform = 'translateY(8px) rotate(45deg)';
                bar2.style.opacity = '0';
                bar3.style.transform = 'translateY(-8px) rotate(-45deg)';
            } else {
                bar1.style.transform = '';
                bar2.style.opacity = '1';
                bar3.style.transform = '';
            }
        }
    };

    // --- Card Interactions (Services & Why Choose) ---
    const setupCardInteractions = (selector) => {
        const cards = document.querySelectorAll(selector);
        cards.forEach((card, index) => {
            const spotlight = card.querySelector('.spotlight');
            if (!spotlight) return;

            let targetX = 0, targetY = 0;
            let currentX = 0, currentY = 0;
            let frameId = null;
            let isHovered = false;

            const animateSpotlight = () => {
                currentX += (targetX - currentX) * 0.08;
                currentY += (targetY - currentY) * 0.08;
                spotlight.style.transform = `translate(${currentX - 250}px, ${currentY - 250}px)`;
                frameId = requestAnimationFrame(animateSpotlight);
            };

            card.addEventListener('mousemove', (e) => {
                const rect = card.getBoundingClientRect();
                targetX = e.clientX - rect.left;
                targetY = e.clientY - rect.top;
            });

            card.addEventListener('mouseenter', () => {
                isHovered = true;
                card.classList.add('active');
                card.classList.remove('shimmer-play');
                void card.offsetWidth; 
                card.classList.add('shimmer-play');

                if (!frameId) {
                    const rect = card.getBoundingClientRect();
                    currentX = rect.width / 2;
                    currentY = rect.height / 2;
                    targetX = currentX;
                    targetY = currentY;
                    animateSpotlight();
                }
            });

            card.addEventListener('mouseleave', () => {
                isHovered = false;
                card.classList.remove('active', 'shimmer-play');
                const rect = card.getBoundingClientRect();
                targetX = rect.width / 2;
                targetY = rect.height / 2;

                setTimeout(() => {
                    if (!isHovered) {
                        cancelAnimationFrame(frameId);
                        frameId = null;
                    }
                }, 600);
            });
        });
    };

    setupCardInteractions('.service-card');
    setupCardInteractions('.why-card');

    // --- GSAP Animations ---
    if (typeof gsap !== 'undefined') {
        // Services Grid Reveal
        gsap.set(".service-card", { opacity: 0, y: 50, scale: 0.96 });
        gsap.to(".service-card", {
            scrollTrigger: {
                trigger: "#service-grid",
                start: "top 88%",
                toggleActions: "play none none none"
            },
            opacity: 1,
            y: 0,
            scale: 1,
            stagger: 0.07,
            duration: 0.9,
            ease: "expo.out"
        });

        // Why Grid Reveal
        gsap.set(".why-card", { opacity: 0, y: 50, scale: 0.96 });
        gsap.to(".why-card", {
            scrollTrigger: {
                trigger: "#why-grid",
                start: "top 88%",
                toggleActions: "play none none none"
            },
            opacity: 1,
            y: 0,
            scale: 1,
            stagger: 0.07,
            duration: 0.9,
            ease: "expo.out"
        });

        // Engagement Models Reveal
        gsap.to(".reveal", {
            scrollTrigger: {
                trigger: "#header-area",
                start: "top 85%",
            },
            opacity: 1,
            y: 0,
            stagger: 0.15,
            duration: 1,
            ease: "power3.out"
        });

        // CTA Entrance
        gsap.fromTo("#cta-animate-target > *",
            { y: 40, opacity: 0 },
            {
                scrollTrigger: {
                    trigger: ".cta-wrapper",
                    start: "top 80%",
                    toggleActions: "play none none reverse"
                },
                y: 0,
                opacity: 1,
                duration: 1.2,
                stagger: 0.15,
                ease: "power3.out"
            }
        );
    }
});
