/*
 * Etiquetas (fase 1) contra o ambiente demo — dados FICTÍCIOS de demo/dados/etiquetas.js — com a API carregada em
 * processo (supertest): PDF de pedido (Correios por volume), de nota (Correios) e do DANFE simplificado, caixas da
 * separação, prévia, calibração, cópia/alteração/exclusão de modelo com auditoria, permissões (Carla só 322.01),
 * empresa não liberada e o histórico das emissões.
 *
 *   npx jest -c jest.dourado.config.js test/integracao/etiquetas_demo     (precisa do script_etiquetas.sql nos demo_*)
 *   ETIQUETAS_SAIDA=/pasta  grava os PDFs gerados nessa pasta (para conferir)
 *
 * O que o teste grava (modelo copiado e emissões) é apagado no fim; os dados do demo/dados/etiquetas.js são refeitos
 * no início. Os pedidos não são fixos: o gerador escolhe os que servem (dadosDemo.pedidos) e o teste usa esses códigos.
 */
const path = require('path');

// Mesmo ambiente do teste dourado (bancos demo_* no MySQL local, uma empresa só, sem cron), antes de carregar a API
const host = process.env.DEMO_DB_HOST || '127.0.0.1';
if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('Este teste só roda no MySQL local do demo.');
Object.assign(process.env, { NODE_ENV: 'test', SAX_SEM_CRON: '1', MULTI_EMPRESA: 'N', DB_HOST: host, DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: 'demo', COD_HASHED: '0' });
for (const v of ['PLUGZAPI_INSTANCIA', 'PLUGZAPI_TOKEN', 'PLUGZAPI_CLIENT_TOKEN', 'PLUGZAPI_TEST']) if (process.env[v] === undefined) process.env[v] = '';
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const fs = require('fs');
const os = require('os');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const u = require('../../demo/dados/util');
const dadosDemo = require('../../demo/dados/etiquetas');
const { tokenAplicacao } = require('../../demo/token');

const SAIDA = process.env.ETIQUETAS_SAIDA || path.join(os.tmpdir(), 'etiquetas-demo');
let app;
let token;
const geracoes = [];
const criados = [];
const ids = {};
// Pedidos escolhidos pelo gerador: P1 (3 volumes, 3 caixas, 1 faturada), P2 (2 volumes, 2 caixas), P3 (1 volume),
// SEM (sem volumes) e OUTRA (empresa 2, não liberada ao Rafael)
let P1;
let P2;
let P3;
let SEM;
let OUTRA;

async function chamar(usuario, metodo, rota, corpo) {
	let r = request(app)[metodo](rota).set('token-api-sax', token).set('x-access-token', jwt.sign({ codigo: usuario }, process.env.SECRET));
	if (corpo !== undefined) r = r.send(corpo);
	const resp = await r.buffer(true).parse((res, cb) => { const partes = []; res.on('data', (p) => partes.push(p)); res.on('end', () => cb(null, Buffer.concat(partes))); });
	// Toda geração grava o histórico: guarda a identificação para apagar no fim
	if (resp.headers['x-etiquetas-geracao']) geracoes.push(resp.headers['x-etiquetas-geracao']);
	return resp;
}
const json = (r) => JSON.parse(r.body.toString('utf8') || 'null');
const paginas = (buffer) => [...buffer.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
function guardar(nome, r) {
	fs.mkdirSync(SAIDA, { recursive: true });
	fs.writeFileSync(path.join(SAIDA, nome), r.body);
}
const avisos = (r) => JSON.parse(decodeURIComponent(r.headers['x-etiquetas-avisos'] || '%5B%5D'));

beforeAll(async () => {
	if (u.PREFIXO !== 'demo') throw new Error('Só nos bancos demo_*.');
	await u.prepararApi().catch(() => {}); // API demo no ar: o gerador copia o modelo de exemplo por ela (sem ela, só avisa)
	await dadosDemo.gerar();
	[P1, P2, P3] = dadosDemo.pedidos.comVolume.map((p) => p.codigo);
	SEM = dadosDemo.pedidos.semVolume;
	OUTRA = dadosDemo.pedidos.outraEmpresa;
	app = require('../../app');
	token = await tokenAplicacao();
	for (const m of await u.sql(`SELECT ID, CHAVE_SISTEMA FROM ${u.T('publico', 'etiqueta_modelo')} WHERE SISTEMA = 'S'`)) ids[m.CHAVE_SISTEMA] = m.ID;
	for (const n of await u.sql(`SELECT CODIGO, NUMERO_NF FROM ${u.T('principal', 'cad_nf')} WHERE FILIAL = 1 AND CHAVE_NFE <> '' AND NUMERO_NF IN (2111, 2112, 2113, 2114)`)) ids[`NF${n.NUMERO_NF}`] = n.CODIGO;
});

afterAll(async () => {
	if (geracoes.length) await u.sql(`DELETE FROM ${u.T('xlog', 'etiqueta_emissao')} WHERE GERACAO IN (?)`, [geracoes]);
	for (const id of criados) {
		await u.sql(`DELETE FROM ${u.T('publico', 'etiqueta_modelo')} WHERE ID = ?`, [id]);
		await u.sql(`DELETE FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA = 'etiqueta_modelo' AND REGISTRO_ID = ?`, [String(id)]).catch(() => {});
	}
	await u.fechar();
	const conexoes = require('../../databases/conexoes_empresa');
	const bancoEmpresa = require('../../utils/banco_empresa');
	await conexoes.obter(bancoEmpresa.empresaPadrao()).fechar().catch(() => {});
});

test('modelos prontos listados (os 6, com 3 padrões)', async () => {
	const r = await chamar(1, 'get', '/etiquetas/modelos?sistema=S&limit=-1');
	expect(r.status).toBe(200);
	const lista = json(r).data;
	expect(lista.map((m) => m.chave_sistema).sort()).toEqual(['CAIXA_SEPARACAO', 'CORREIOS_FATURAMENTO', 'CORREIOS_PEDIDO', 'DANFE_SIMPLIFICADO_ETIQUETA', 'ENDERECO_PEDIDO_PIMACO_6183', 'ITEM_PEDIDO_100X50']);
	expect(lista.filter((m) => m.padrao === 'S').map((m) => m.origem).sort()).toEqual(['CAIXA', 'FATURAMENTO', 'PEDIDO']);
});

test('PDF de pedidos no rolo dos Correios: 3 + 2 volumes = 5 etiquetas do tamanho do rolo', async () => {
	const r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.CORREIOS_PEDIDO, registros: [{ id: P1 }, { id: P2 }], extras: { texto1: 'Frágil – manuseie com cuidado' } });
	expect(r.status).toBe(200);
	expect(r.headers['content-type']).toMatch(/application\/pdf/);
	expect(r.headers['x-etiquetas-total']).toBe('5');
	const p = paginas(r.body);
	expect(p).toHaveLength(5);
	expect(Math.abs(p[0][0] - 301.49)).toBeLessThan(0.01);
	expect(Math.abs(p[0][1] - 391.49)).toBeLessThan(0.01);
	guardar('pedido_correios.pdf', r);
});

test('pedido sem volumes: 422 pedindo a quantidade; com a quantidade informada, gera', async () => {
	let r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.CORREIOS_PEDIDO, registros: [{ id: SEM }] });
	expect(r.status).toBe(422);
	expect(json(r).sem_volume).toEqual([`Pedido ${SEM}`]);
	r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.CORREIOS_PEDIDO, registros: [{ id: SEM, volumes: 2 }], simular: true });
	expect(r.status).toBe(200);
	expect(json(r).total).toBe(2);
});

test('PDF de notas (Correios) e do DANFE simplificado em etiqueta', async () => {
	let r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.CORREIOS_FATURAMENTO, registros: [{ id: ids.NF2111 }] });
	expect(r.status).toBe(200);
	expect(r.headers['x-etiquetas-total']).toBe('2');
	guardar('nota_correios.pdf', r);

	r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.DANFE_SIMPLIFICADO_ETIQUETA, registros: [{ id: ids.NF2111 }, { id: ids.NF2112 }, { id: ids.NF2113 }], extras: { texto1: 'Conferir na entrega' } });
	expect(r.status).toBe(200);
	expect(r.headers['x-etiquetas-total']).toBe('6');
	expect(avisos(r)).toEqual([]);
	guardar('danfe_simplificado.pdf', r);

	// Sem modelo: o padrão da origem (DANFE); nota sem volumes pede a quantidade
	r = await chamar(1, 'post', '/etiquetas/gerar', { origem: 'FATURAMENTO', registros: [{ id: ids.NF2114 }] });
	expect(r.status).toBe(422);
	expect(json(r).message).toMatch(/Informe a quantidade de etiquetas/);
});

test('caixas da separação: só as não faturadas, numeradas entre todas as caixas do pedido', async () => {
	let r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.CAIXA_SEPARACAO, registros: [{ id: P1 }], simular: true });
	expect(json(r).total).toBe(2);
	r = await chamar(1, 'get', `/etiquetas/documentos/CAIXA?ids=${P1}`);
	expect(json(r).data[0].caixas.map((c) => c.numero)).toEqual(['2/3', '3/3']);
	r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.CAIXA_SEPARACAO, registros: [{ id: P1 }, { id: P2 }] });
	expect(r.status).toBe(200);
	expect(r.headers['x-etiquetas-total']).toBe('4');
	guardar('caixas_separacao.pdf', r);
});

test('item do pedido e endereçamento em folha Pimaco a partir da posição 9', async () => {
	let r = await chamar(1, 'get', `/etiquetas/documentos/PEDIDO?ids=${P1}`);
	const itens = json(r).data[0].itens;
	expect(itens.length).toBeGreaterThan(0);
	r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.ITEM_PEDIDO_100X50, registros: [{ id: P1, itens: [{ seq: itens[0].seq, copias: 2 }] }] });
	expect(r.status).toBe(200);
	expect(r.headers['x-etiquetas-total']).toBe('2');
	guardar('itens_pedido.pdf', r);
	r = await chamar(1, 'post', '/etiquetas/gerar', { modelo_id: ids.ENDERECO_PEDIDO_PIMACO_6183, registros: [{ id: P1 }, { id: P2 }, { id: P3 }], posicao_inicial: 9 });
	expect(r.status).toBe(200);
	expect(r.headers['x-etiquetas-paginas']).toBe('2');
	expect(paginas(r.body)[0].map(Math.round)).toEqual([612, 792]); // Carta
	guardar('enderecamento_pimaco.pdf', r);
});

test('permissões e empresa não liberada: Carla e Rafael só têm 322.01', async () => {
	let r = await chamar(2, 'post', '/etiquetas/gerar', { modelo_id: ids.DANFE_SIMPLIFICADO_ETIQUETA, registros: [{ id: ids.NF2111 }] });
	expect(r.status).toBe(403);
	expect(json(r).message).toMatch(/112 - Faturamentos/);
	r = await chamar(2, 'post', '/etiquetas/gerar', { modelo_id: ids.CORREIOS_PEDIDO, registros: [{ id: P1 }], simular: true });
	expect(r.status).toBe(200);
	// O pedido OUTRA é da empresa 2, não liberada para o Rafael (Carla tem as empresas 1 e 2)
	r = await chamar(3, 'post', '/etiquetas/gerar', { modelo_id: ids.CORREIOS_PEDIDO, registros: [{ id: OUTRA, volumes: 1 }] });
	expect(r.status).toBe(404);
	expect(json(r).faltam).toEqual([OUTRA]);
	r = await chamar(2, 'post', `/etiquetas/modelos/${ids.CORREIOS_PEDIDO}/copiar`, { nome: 'Cópia da Carla' });
	expect(r.status).toBe(403);
});

test('copiar, alterar e excluir modelo, com histórico de alterações; o pronto não muda o layout', async () => {
	let r = await chamar(1, 'post', `/etiquetas/modelos/${ids.CORREIOS_PEDIDO}/copiar`, { nome: 'Teste automático – Correios' });
	expect(r.status).toBe(201);
	const copia = json(r);
	criados.push(copia.id);
	expect(copia).toMatchObject({ sistema: 'N', padrao: 'N', modelo_origem_id: ids.CORREIOS_PEDIDO });
	const elementos = copia.layout.elementos.map((e) => (e.id === 'extra1' ? { ...e, texto: 'FRÁGIL: {extra.texto1}' } : e));
	r = await chamar(1, 'put', `/etiquetas/modelos/${copia.id}`, { layout: { versao: 1, elementos }, ajuste_y: 0.5 });
	expect(r.status).toBe(200);
	const log = await u.sql(`SELECT ACAO, ALTERACOES FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA = 'etiqueta_modelo' AND REGISTRO_ID = ? ORDER BY ID`, [String(copia.id)]);
	if (log) {
		expect(log.map((l) => l.ACAO)).toEqual(['I', 'A']);
		expect(String(log[1].ALTERACOES)).toMatch(/alterados: extra1/);
	}
	r = await chamar(1, 'put', `/etiquetas/modelos/${ids.CORREIOS_PEDIDO}`, { layout: { versao: 1, elementos: [] } });
	expect(r.status).toBe(422);
	r = await chamar(1, 'post', '/etiquetas/modelos', { nome: 'Teste automático – Correios', origem: 'PEDIDO', unidade: 'VOLUME', gabarito: 'ROLO_100X50', layout: { elementos: [] } });
	expect(r.status).toBe(422); // nome repetido na origem
	r = await chamar(1, 'delete', `/etiquetas/modelos/${copia.id}`);
	expect(r.status).toBe(200);
});

test('prévia com dados de exemplo, folha de calibração, parâmetro ao faturar e histórico das emissões', async () => {
	let r = await chamar(1, 'post', '/etiquetas/previa', { modelo_id: ids.DANFE_SIMPLIFICADO_ETIQUETA });
	expect(r.status).toBe(200);
	guardar('previa_danfe_exemplo.pdf', r);
	r = await chamar(1, 'post', '/etiquetas/calibracao', { gabarito: 'PIMACO_6180', ajuste_x: 0.5 });
	expect(r.status).toBe(200);
	expect(r.headers['x-etiquetas-total']).toBe('30');
	r = await chamar(1, 'get', '/etiquetas/parametros/faturar?filial=1');
	expect(json(r)).toMatchObject({ imprimir: 'N', modelo: { id: ids.DANFE_SIMPLIFICADO_ETIQUETA } });
	r = await chamar(1, 'get', `/etiquetas/emissoes?origem=PEDIDO&registros=${P1}`);
	const minhas = json(r).data.filter((e) => geracoes.includes(e.geracao));
	expect(minhas.length).toBeGreaterThan(0);
	expect(minhas[0]).toMatchObject({ origem: 'PEDIDO', registro_id: P1, formato: 'PDF' });
});
