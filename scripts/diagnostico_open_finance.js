/*
 * Diagnóstico da conexão com a TecnoSpeed (Open Finance), para rodar no servidor da API quando o vínculo da conta
 * (Contas movimento > Open Finance) responde "Acesso negado ... (HTTP 403)". Só consulta: não cadastra nada.
 *
 *   node scripts/diagnostico_open_finance.js <prefixo do banco> <CNPJ da empresa>
 *
 * Mostra, sem imprimir token nem senha:
 *   - de onde vêm as credenciais (EMPRESA_<PREFIXO>_OPEN_FINANCE_* ou OPEN_FINANCE_*) e o endereço usado;
 *   - o IP de saída do Node (o mesmo caminho da API; pode diferir do curl/navegador quando há proxy no Windows);
 *   - a resposta da TecnoSpeed em GET /payer, com e sem o User-Agent: status, quem respondeu (servidor/WAF da AWS ou a
 *     aplicação deles) e o começo do corpo.
 */
require('dotenv').config();

const [prefixoArg, cnpjArg] = process.argv.slice(2);
const prefixo = String(prefixoArg || '').trim();
const cnpj = String(cnpjArg || '').replace(/\D/g, '');
if (!prefixo || !cnpj) {
	console.log('Uso: node scripts/diagnostico_open_finance.js <prefixo do banco> <CNPJ da empresa>');
	process.exit(1);
}

function config(nome) {
	const proprio = process.env[`EMPRESA_${prefixo.toUpperCase()}_${nome}`];
	return { valor: proprio !== undefined ? proprio : process.env[nome], origem: proprio !== undefined ? `EMPRESA_${prefixo.toUpperCase()}_${nome}` : nome };
}

const url = config('OPEN_FINANCE_URL');
const cnpjsh = config('OPEN_FINANCE_CNPJSH');
const tokensh = config('OPEN_FINANCE_TOKENSH');
const simulado = String(config('OPEN_FINANCE_SIMULADO').valor || '').toUpperCase() === 'S';
const base = String(url.valor || '').replace(/\/+$/, '');
const cnpjSh = String(cnpjsh.valor || '').replace(/\D/g, '');
const token = String(tokensh.valor || '');
const mascarar = (v) => (v ? `${'*'.repeat(Math.max(0, v.length - 4))}${v.slice(-4)}` : '(vazio)');

async function chamar(rotulo, cabecalhos) {
	try {
		const r = await fetch(`${base}/payer`, { method: 'GET', headers: cabecalhos });
		const corpo = (await r.text()).replace(/\s+/g, ' ').trim();
		const quem = r.headers.get('server') || '-';
		const aws = ['x-amzn-requestid', 'x-amzn-errortype', 'x-amz-cf-id'].filter((h) => r.headers.get(h)).map((h) => `${h}=${r.headers.get(h)}`).join(' ');
		console.log(`\n[${rotulo}] HTTP ${r.status} ${r.statusText} | server: ${quem}${aws ? ` | ${aws}` : ''}`);
		console.log(`  corpo: ${corpo.slice(0, 400) || '(vazio)'}`);
	} catch (erro) {
		console.log(`\n[${rotulo}] falhou sem resposta: ${erro.cause ? erro.cause.code || erro.cause.message : erro.message}`);
	}
}

(async () => {
	console.log('== Configuração (prefixo ' + prefixo + ')');
	console.log(`  URL: ${base || '(vazia)'}  [${url.origem}]`);
	console.log(`  CNPJ da software house: ${mascarar(cnpjSh)}  [${cnpjsh.origem}]`);
	console.log(`  Token da software house: ${token ? `${token.length} caracteres, termina em ${token.slice(-4)}` : '(vazio)'}  [${tokensh.origem}]`);
	console.log(`  Simulado: ${simulado ? 'SIM (não chama a TecnoSpeed)' : 'não'}`);
	if (!base || !cnpjSh || !token) { console.log('\nFalta configuração: preencha OPEN_FINANCE_URL, OPEN_FINANCE_CNPJSH e OPEN_FINANCE_TOKENSH no .env da API.'); return; }
	if (/staging/i.test(base)) console.log('  ATENÇÃO: a URL é de homologação (staging); em produção use https://api.pagamentobancario.com.br/api/v1');

	try {
		const ip = await (await fetch('https://api.ipify.org')).text();
		console.log(`\n== IP de saída do Node: ${ip}  (é este que precisa estar na whitelist da TecnoSpeed)`);
	} catch (erro) {
		console.log(`\n== IP de saída do Node: não consegui consultar (${erro.message})`);
	}

	const comuns = { cnpjsh: cnpjSh, tokensh: token, payercpfcnpj: cnpj, Accept: 'application/json' };
	await chamar('com User-Agent MaestriaTech/1.0 (como a API chama)', { ...comuns, 'User-Agent': 'MaestriaTech/1.0' });
	await chamar('sem User-Agent (para comparar)', comuns);

	console.log('\nComo ler:');
	console.log('  - 200 com User-Agent: a conexão está certa; o problema está no cadastro da conta (veja o retorno no navegador, F12 > Rede).');
	console.log('  - 403 com corpo HTML ou vazio e server "awselb"/CloudFront: bloqueio da segurança (WAF) da TecnoSpeed: IP de saída acima não liberado ou bloqueio por excesso de chamadas. Mande este resultado ao suporte da TecnoSpeed.');
	console.log('  - 401/403 com JSON ("CNPJ ou TOKEN incorretos", "cliente migrado"...): credenciais da software house ou o pagador (CNPJ) na TecnoSpeed.');
})();
