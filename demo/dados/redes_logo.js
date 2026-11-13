// Logo / imagem das redes/grupos (Clientes > Rede e Grupos > Logo / imagem; script_redes_logo.sql):
//   - "Rede Auto Prime" e "Concessionárias Vale Sul" (redes fictícias da previsão de carregamento) ganham uma logo
//     fictícia gerada aqui: as iniciais em branco sobre um quadrado de cantos arredondados na cor da marca, com fundo
//     transparente (PNG) — nada de marca real;
//   - gravadas pela API (PUT /rede_grupo/:id/logo), para o histórico da rede mostrar "Logo / imagem: incluída";
//   - aparecem na coluna "Logo" da listagem de redes e no selo da rede da PPCP > Previsão de carregamento.
// Rodar depois de dados/previsao_carregamento.js. Sozinho: node demo/dados/redes_logo.js (só inclui a logo que falta).
const sharp = require('sharp');
const u = require('./util');

const LOGOS = [
	{ rede: 'Rede Auto Prime', iniciais: 'AP', fundo: '#C00000', faixa: '#7A0000' },
	{ rede: 'Concessionárias Vale Sul', iniciais: 'VS', fundo: '#1F4E79', faixa: '#0F2A44' },
];

/** PNG 256 x 256 com as iniciais (desenhado em SVG e convertido pelo sharp; a API recebe só o PNG). */
async function desenharLogo({ iniciais, fundo, faixa }) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
		<rect x="8" y="8" width="240" height="240" rx="44" fill="${fundo}"/>
		<path d="M8 176 H248 V204 Q248 248 204 248 H52 Q8 248 8 204 Z" fill="${faixa}"/>
		<text x="128" y="150" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="112" font-weight="700" fill="#FFFFFF" letter-spacing="4">${iniciais}</text>
		<circle cx="128" cy="212" r="9" fill="#FFFFFF" opacity=".85"/>
	</svg>`;
	return sharp(Buffer.from(svg)).png().toBuffer();
}

async function gerar(ctx) {
	const incluidas = [];
	for (const logo of LOGOS) {
		const [r] = await u.sql(`SELECT CODIGO c, LOGO IS NOT NULL tem FROM ${u.T('publico', 'redes_grupos')} WHERE NOME = ?`, [logo.rede]);
		if (!r || Number(r.tem)) continue;
		const png = await desenharLogo(logo);
		await u.api('PUT', `/rede_grupo/${r.c}/logo`, { imagem: `data:image/png;base64,${png.toString('base64')}` });
		incluidas.push(logo.rede);
	}
	if (ctx && ctx.contagem) ctx.contagem['logos de redes'] = LOGOS.length;
	return { incluidas };
}

module.exports = { gerar, desenharLogo };

if (require.main === module) {
	u.prepararApi()
		.then(() => gerar())
		.then((r) => console.log('Logos das redes:', JSON.stringify(r)))
		.then(() => u.fechar())
		.catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
