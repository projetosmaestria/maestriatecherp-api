/*
 * Etiquetas: exportar e importar a configuração dos modelos contra o ambiente demo (dados FICTÍCIOS criados pelo
 * próprio teste), com a API carregada em processo (supertest): cria um modelo com imagem embutida e logo, exporta,
 * importa o mesmo arquivo duas vezes (nomes " (importado)" e " (importado 2)"), confere o novo modelo igual ao original
 * menos os campos da base (empresa, padrão, usuários, datas), a auditoria com o arquivo, a prévia sem gravar e a
 * exportação de um modelo pronto do sistema (sai como modelo comum).
 *
 *   node --no-turbo-escape node_modules/jest/bin/jest.js -c jest.dourado.config.js test/integracao/etiquetas_transferencia_demo
 *
 * Tudo o que o teste grava (modelos e o log deles) é apagado no fim.
 */
const path = require('path');

const host = process.env.DEMO_DB_HOST || '127.0.0.1';
if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('Este teste só roda no MySQL local do demo.');
Object.assign(process.env, { NODE_ENV: 'test', SAX_SEM_CRON: '1', MULTI_EMPRESA: 'N', DB_HOST: host, DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: 'demo', COD_HASHED: '0' });
for (const v of ['PLUGZAPI_INSTANCIA', 'PLUGZAPI_TOKEN', 'PLUGZAPI_CLIENT_TOKEN', 'PLUGZAPI_TEST']) if (process.env[v] === undefined) process.env[v] = '';
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const jwt = require('jsonwebtoken');
const request = require('supertest');
const u = require('../../demo/dados/util');
const { tokenAplicacao } = require('../../demo/token');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const NOME = `Teste transferência ${Date.now().toString(36)}`;
let app;
let token;
const criados = [];

async function chamar(metodo, rota, corpo, usuario = 1) {
	let r = request(app)[metodo](rota).set('token-api-sax', token).set('x-access-token', jwt.sign({ codigo: usuario }, process.env.SECRET));
	if (corpo !== undefined) r = r.send(corpo);
	return r;
}
const BASE = ['id', 'filial', 'filial_nome', 'padrao', 'sistema', 'chave_sistema', 'modelo_origem_id', 'usuario_cadastro', 'data_cadastro', 'usuario_alteracao', 'data_alteracao', 'emissoes', 'nome'];
const semBase = (m) => Object.fromEntries(Object.entries(m).filter(([k]) => !BASE.includes(k)));

beforeAll(async () => {
	if (u.PREFIXO !== 'demo') throw new Error('Só nos bancos demo_*.');
	app = require('../../app');
	token = await tokenAplicacao();
});

afterAll(async () => {
	for (const id of criados) {
		await u.sql(`DELETE FROM ${u.T('publico', 'etiqueta_modelo')} WHERE ID = ?`, [id]);
		await u.sql(`DELETE FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA = 'etiqueta_modelo' AND REGISTRO_ID = ?`, [String(id)]).catch(() => {});
	}
	await u.fechar();
	const conexoes = require('../../databases/conexoes_empresa');
	const bancoEmpresa = require('../../utils/banco_empresa');
	await conexoes.obter(bancoEmpresa.empresaPadrao()).fechar().catch(() => {});
});

test('exportar um modelo, importar o mesmo arquivo e conferir o novo igual menos os campos da base', async () => {
	// Modelo de origem, com empresa 1, padrão e ajuste (campos que não podem viajar) e imagem embutida
	let r = await chamar('post', '/etiquetas/modelos', {
		nome: NOME, descricao: 'Criado pelo teste de transferência', origem: 'PEDIDO', unidade: 'VOLUME', gabarito: 'ROLO_100X50',
		ajuste_x: 1.2, ajuste_y: -0.4, filial: 1, padrao: 'N',
		layout: { elementos: [
			{ id: 'num', tipo: 'texto', x: 3, y: 3, largura: 60, altura: 8, texto: 'Pedido {pedido.numero}', negrito: true },
			{ id: 'img', tipo: 'imagem', origem: 'arquivo', dados: PNG, x: 70, y: 3, largura: 25, altura: 12 },
			{ id: 'logo', tipo: 'imagem', origem: 'logo_empresa', x: 70, y: 20, largura: 25, altura: 12 },
			{ id: 'cb', tipo: 'barras', x: 3, y: 20, largura: 60, altura: 15, valor: '{pedido.numero}' },
		] },
	});
	expect(r.status).toBe(201);
	const original = r.body;
	criados.push(original.id);

	r = await chamar('get', `/etiquetas/modelos/exportar?ids=${original.id}`);
	expect(r.status).toBe(200);
	expect(r.headers['x-arquivo']).toMatch(/^etiqueta-teste-transferencia-.+\.json$/);
	const arquivo = r.body;
	expect(arquivo).toMatchObject({ formato: 'saxweb-etiqueta', versao: 1, quantidade: 1 });
	const texto = JSON.stringify(arquivo);
	expect(texto).toContain(PNG);
	for (const campo of ['filial', 'padrao', 'usuario_', 'data_cadastro', `"id":${original.id}`, 'modelo_origem']) expect(texto).not.toContain(campo);

	// Prévia: nada gravado
	const antes = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('publico', 'etiqueta_modelo')}`);
	r = await chamar('post', '/etiquetas/modelos/importar', { arquivo, nome_arquivo: 'teste.json', simular: true });
	expect(r.status).toBe(200);
	expect(r.body.modelos[0]).toMatchObject({ situacao: 'criar', renomeado: true, nome: `${NOME} (importado)` });
	expect(r.body.modelos[0].avisos.join(' ')).toMatch(/logo da empresa/);
	expect((await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('publico', 'etiqueta_modelo')}`))[0].qtd).toBe(antes[0].qtd);

	// Importa duas vezes: nunca sobrescreve
	r = await chamar('post', '/etiquetas/modelos/importar', { arquivo, nome_arquivo: 'teste.json' });
	expect(r.status).toBe(201);
	expect(r.body).toMatchObject({ criados: 1, renomeados: 1, recusados: 0 });
	const id1 = r.body.modelos[0].id;
	criados.push(id1);
	r = await chamar('post', '/etiquetas/modelos/importar', { arquivo, nome_arquivo: 'teste.json' });
	const id2 = r.body.modelos[0].id;
	criados.push(id2);
	expect(r.body.modelos[0].nome).toBe(`${NOME} (importado 2)`);

	const novo = (await chamar('get', `/etiquetas/modelos/${id1}`)).body;
	expect(novo).toMatchObject({ nome: `${NOME} (importado)`, filial: null, padrao: 'N', ativo: 'S', sistema: 'N', modelo_origem_id: null, usuario_cadastro: 1 });
	expect(semBase(novo)).toEqual({ ...semBase((await chamar('get', `/etiquetas/modelos/${original.id}`)).body), emissoes: undefined, filial_nome: undefined });
	expect(novo.layout.elementos.find((e) => e.id === 'img').dados).toBe(PNG);
	expect((await chamar('get', `/etiquetas/modelos/${original.id}`)).body.nome).toBe(NOME);

	const [log] = await u.sql(`SELECT ACAO, ALTERACOES FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA = 'etiqueta_modelo' AND REGISTRO_ID = ? ORDER BY ID DESC LIMIT 1`, [String(id1)]);
	expect(log.ACAO).toBe('I');
	expect(String(log.ALTERACOES)).toMatch(/Importado do arquivo.*teste\.json \(exportado em/);
});

test('modelo pronto do sistema exporta como modelo comum e importa com outro nome', async () => {
	const [pronto] = await u.sql(`SELECT ID, NOME FROM ${u.T('publico', 'etiqueta_modelo')} WHERE SISTEMA = 'S' ORDER BY ID LIMIT 1`);
	let r = await chamar('get', `/etiquetas/modelos/exportar?ids=${pronto.ID}`);
	expect(r.status).toBe(200);
	expect(JSON.stringify(r.body)).not.toMatch(/sistema|chave_sistema/);
	r = await chamar('post', '/etiquetas/modelos/importar', { arquivo: r.body, nome_arquivo: 'pronto.json' });
	expect(r.status).toBe(201);
	criados.push(r.body.modelos[0].id);
	const novo = (await chamar('get', `/etiquetas/modelos/${r.body.modelos[0].id}`)).body;
	expect(novo).toMatchObject({ nome: `${pronto.NOME} (importado)`, sistema: 'N', padrao: 'N', chave_sistema: null });
});

test('arquivo que não é do SAX Web: 422 sem gravar', async () => {
	const r = await chamar('post', '/etiquetas/modelos/importar', { arquivo: { qualquer: 1 }, simular: true });
	expect(r.status).toBe(422);
	expect(r.body.message).toMatch(/não é uma configuração de etiquetas/);
});
