/*
 * Etiquetas de ordem de serviço, recebimento, entrada, apontamento e ordem de produção contra o ambiente demo (dados
 * FICTÍCIOS), com a API carregada em processo: documentos da tela, PDF com o modelo pronto, registro inexistente,
 * permissão por origem e empresa não liberada.
 *
 *   npx jest -c jest.dourado.config.js test/integracao/etiquetas_operacionais     (script_etiquetas.sql aplicado nos demo_*)
 *   ETIQUETAS_SAIDA=/pasta  grava os PDFs nessa pasta (para conferir)
 *
 * As emissões gravadas são apagadas no fim.
 */
const path = require('path');
const host = process.env.DEMO_DB_HOST || '127.0.0.1';
if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('Este teste só roda no MySQL local do demo.');
Object.assign(process.env, { NODE_ENV: 'test', SAX_SEM_CRON: '1', MULTI_EMPRESA: 'N', DB_HOST: host, DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: 'demo', COD_HASHED: '0' });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const fs = require('fs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const u = require('../../demo/dados/util');
const { tokenAplicacao } = require('../../demo/token');

const CARLA = 2; // só etiquetas de pedidos (322.01) entre as permissões de etiqueta
let app;
let token;
const geracoes = [];
const reg = {};

async function chamar(usuario, metodo, rota, corpo) {
	let r = request(app)[metodo](rota).set('token-api-sax', token).set('x-access-token', jwt.sign({ codigo: usuario }, process.env.SECRET));
	if (corpo !== undefined) r = r.send(corpo);
	const resp = await r.buffer(true).parse((res, cb) => { const partes = []; res.on('data', (p) => partes.push(p)); res.on('end', () => cb(null, Buffer.concat(partes))); });
	if (resp.headers['x-etiquetas-geracao']) geracoes.push(resp.headers['x-etiquetas-geracao']);
	return resp;
}
const json = (r) => JSON.parse(r.body.toString('utf8') || 'null');

beforeAll(async () => {
	if (u.PREFIXO !== 'demo') throw new Error('Só nos bancos demo_*.');
	app = require('../../app');
	token = await tokenAplicacao();
	const lista = async (sql) => (await u.sql(sql)).map((l) => Number(l.c));
	reg.ORDEM_SERVICO = await lista(`SELECT CODIGO c FROM ${u.T('principal', 'cad_orca')} WHERE TIPO = 3 ORDER BY CODIGO LIMIT 3`);
	reg.RECEBIMENTO = await lista(`SELECT CODIGO c FROM ${u.T('financeiro', 'ct_receb')} WHERE FILIAL = 1 AND CLIENTE > 0 ORDER BY CODIGO DESC LIMIT 5`);
	reg.ENTRADA = await lista(`SELECT ID_ENTRADA c FROM ${u.T('producao', 'apontamento_entrada')} ORDER BY ID_ENTRADA LIMIT 3`);
	reg.APONTAMENTO = await lista(`SELECT ID_APONTAMENTO c FROM ${u.T('producao', 'apontamento_detalhe')} WHERE PRODUZIDO > 0 ORDER BY ID_APONTAMENTO LIMIT 3`);
	reg.ORDEM_PRODUCAO = await lista(`SELECT CODIGO c FROM ${u.T('producao', 'producoes')} ORDER BY CODIGO LIMIT 3`);
	reg.pedido = (await lista(`SELECT CODIGO c FROM ${u.T('principal', 'cad_orca')} WHERE TIPO = 1 ORDER BY CODIGO LIMIT 1`))[0];
});

afterAll(async () => {
	if (geracoes.length) await u.sql(`DELETE FROM ${u.T('xlog', 'etiqueta_emissao')} WHERE GERACAO IN (?)`, [geracoes]);
	await u.fechar();
	const conexoes = require('../../databases/conexoes_empresa');
	await conexoes.obter(require('../../utils/banco_empresa').empresaPadrao()).fechar().catch(() => {});
});

describe.each(['ORDEM_SERVICO', 'RECEBIMENTO', 'ENTRADA', 'APONTAMENTO', 'ORDEM_PRODUCAO'])('%s', (origem) => {
	test('documentos na ordem pedida, com o texto que identifica o registro', async () => {
		const pedidos = [...reg[origem]].reverse();
		const r = await chamar(1, 'get', `/etiquetas/documentos/${origem}?ids=${pedidos.join(',')},99999999`);
		expect(r.status).toBe(200);
		const d = json(r);
		expect(d.data.map((x) => x.id)).toEqual(pedidos);
		expect(d.faltam).toEqual([99999999]);
		for (const x of d.data) expect([x.id, x.rotulo.length > 3, x.cliente.length > 3]).toEqual([x.id, true, true]);
	});
	test('PDF com o modelo pronto (o padrão da origem), × cópias, e o histórico da emissão', async () => {
		const r = await chamar(1, 'post', '/etiquetas/gerar', { origem, registros: reg[origem].map((id, i) => ({ id, copias: i ? 1 : 2 })) });
		if (r.status !== 200) throw new Error(r.body.toString());
		expect(r.headers['x-etiquetas-total']).toBe(String(reg[origem].length + 1));
		expect(r.body.subarray(0, 4).toString()).toBe('%PDF');
		if (process.env.ETIQUETAS_SAIDA) fs.writeFileSync(path.join(process.env.ETIQUETAS_SAIDA, `${origem}.pdf`), r.body);
		const h = json(await chamar(1, 'get', `/etiquetas/emissoes?origem=${origem}&registros=${reg[origem][0]}`));
		expect(h.data[0]).toMatchObject({ origem, registro_id: reg[origem][0], quantidade: 2 });
	});
	test('registro que não existe: 404', async () => {
		const r = await chamar(1, 'post', '/etiquetas/gerar', { origem, registros: [{ id: 99999999 }] });
		expect(r.status).toBe(404);
		expect(json(r).message).toMatch(/não encontrad/);
	});
	test('sem a permissão da origem: 403 com o caminho', async () => {
		const codigo = { ORDEM_SERVICO: '017.27', RECEBIMENTO: '151.01' }[origem] || '400.08';
		const [tem] = await u.sql(`SELECT COUNT(*) n FROM ${u.T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES = ?`, [CARLA, codigo]);
		if (Number(tem.n)) return;
		const r = await chamar(CARLA, 'get', `/etiquetas/documentos/${origem}?ids=${reg[origem][0]}`);
		expect(r.status).toBe(403);
		expect(json(r).message).toContain(codigo);
	});
});

test('um pedido não sai como ordem de serviço', async () => {
	const r = await chamar(1, 'get', `/etiquetas/documentos/ORDEM_SERVICO?ids=${reg.pedido}`);
	expect(json(r)).toMatchObject({ data: [], faltam: [reg.pedido] });
});
