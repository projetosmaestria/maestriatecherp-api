const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * Parâmetros que o SAX desktop usa no cadastro e na consulta de clientes (CADCLIENTES.pas e
 * u_consultaClientes.pas), lidos para aplicar as mesmas regras no SAX Web:
 *
 *   Parâmetros do sistema (principal.parametros, uma linha) — Parâmetros do sistema > Geral > Clientes
 *   Parâmetros da empresa (principal.empresas, uma linha por empresa/filial) — Empresa > Parâmetros
 *
 * No desktop vale a empresa escolhida no login; no SAX Web, a empresa com o CNPJ usado no login e,
 * sem ela (ou com banco único), a primeira empresa ativa.
 *
 * O catálogo (rótulos e explicações) fica em utils/parametros_catalogo.js.
 */

const { ASSUNTOS, todos } = require('./parametros_catalogo');

const SISTEMA = ASSUNTOS.clientes.sistema;
const EMPRESA = ASSUNTOS.clientes.empresa;

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const soDigitos = (v) => String(v || '').replace(/\D/g, '');

// Colunas do catálogo que existem na base (bases antigas podem não ter alguma): consulta com cache por banco.
// Faltando alguma coluna pedida, confere o banco de novo (no máximo a cada minuto): o script aplicado com a API
// no ar passa a valer sem reiniciar
const cacheColunas = new Map();
const RECONFERIR_MS = 60 * 1000;
async function colunasExistentes(tabela, lista) {
	const banco = `${bancoEmpresa.prefixo()}_principal`;
	const chave = `${banco}.${tabela}`;
	const ler = async () => {
		const linhas = await consultar('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela', { banco, tabela });
		cacheColunas.set(chave, { colunas: new Set(linhas.map((l) => String(l.c).toUpperCase())), em: Date.now() });
	};
	if (!cacheColunas.has(chave)) await ler();
	let guardado = cacheColunas.get(chave);
	if (lista.some((c) => !guardado.colunas.has(String(c).toUpperCase())) && Date.now() - guardado.em > RECONFERIR_MS) {
		await ler();
		guardado = cacheColunas.get(chave);
	}
	return lista.filter((c) => guardado.colunas.has(String(c).toUpperCase()));
}

async function sistema() {
	const colunas = await colunasExistentes('parametros', Object.keys(todos('sistema')));
	if (!colunas.length) return {};
	const [linha] = await consultar(`SELECT ${colunas.join(', ')} FROM parametros LIMIT 1`);
	return linha || {};
}

/** Empresa (filial) cujos parâmetros valem para o usuário: a do CNPJ do login ou a primeira ativa. */
async function empresaDoLogin() {
	let cnpj = '';
	try { cnpj = soDigitos(bancoEmpresa.atual().cnpj); } catch (e) { cnpj = ''; }
	const extras = await colunasExistentes('empresas', Object.keys(todos('empresa')));
	const empresas = await consultar(`SELECT FILIAL filial, CNPJ cnpj, NOME_FANTASIA nome_fantasia, RAZAO_SOCIAL razao_social, CIDADE cidade, ESTADO estado, ATIV_EMPR ativ_empr
		${extras.length ? ', ' + extras.join(', ') : ''} FROM empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY FILIAL`);
	return (cnpj && empresas.find((e) => soDigitos(e.cnpj) === cnpj)) || empresas[0] || null;
}

/** Regras do cadastro de clientes já interpretadas (S/N viram booleanos). */
async function regras() {
	const [s, e] = await Promise.all([sistema(), empresaDoLogin()]);
	const sim = (v) => String(v || '').toUpperCase() === 'S';
	return {
		exigir_vendedor: sim(s.EXIGIR_VEND),
		exigir_rede_grupo: sim(s.OBRIGAR_REDE_GRUPO),
		exigir_tabela_preco: sim(s.OBRIGAR_TABELA_PRECO),
		consumidor_final_padrao: sim(s.CAD_CLIENTE_CONSUMIDOR_FINAL),
		vincular_vendedor: sim(s.VINCULA_VENDEDOR_CLIENTE),
		alteracao_dinamica_vendedor: sim(s.ALTERACAO_DINAMICA_VENDEDOR),
		exigir_rg: e ? sim(e.RG_CLIENTE_OBRIGATORIO) : false,
		exigir_endereco: e ? sim(e.ENDERECO_CLIENTE_OBRIGATORIO) : false,
		permitir_doc_repetido: e ? sim(e.CPF_REPETIDO) : false,
		limite_credito_padrao: e ? Number(e.LIMITE_CREDITO) || 0 : 0,
		// Cliente novo: cidade e UF da empresa; distribuidora/indústria cadastra pessoa jurídica
		cidade_padrao: e ? String(e.cidade || '').trim() : '',
		estado_padrao: e ? String(e.estado || '').trim() : '',
		pessoa_padrao: e && ['D', 'I'].includes(String(e.ativ_empr || '').trim().charAt(0)) ? 'J' : (s.TIPO_PESSOA_NOVO_CADASTRO === 'F' ? 'F' : 'J'),
		empresa: e ? { filial: e.filial, nome: String(e.nome_fantasia || '').trim() || String(e.razao_social || '').trim() } : null,
	};
}

/*
 * Empresa do login é livraria (empresas.SISTEMA = 'L', ZCAD_EMPRSISTEMA no desktop): o cadastro de marcas se chama
 * "Editoras / Marcas". Consultado a cada página (GET /auth/acesso), por isso guarda a resposta por 5 minutos.
 */
let cacheLivraria = null;
async function livraria() {
	if (!cacheLivraria) cacheLivraria = bancoEmpresa.porEmpresa(() => new Map());
	let cnpj = '';
	try { cnpj = soDigitos(bancoEmpresa.atual().cnpj); } catch (e) { cnpj = ''; }
	const cache = cacheLivraria();
	const guardado = cache.get(cnpj);
	if (guardado && Date.now() - guardado.em < 5 * 60 * 1000) return guardado.valor;
	let valor = false;
	try {
		const e = await empresaDoLogin();
		valor = !!e && String(e.SISTEMA || '').trim().toUpperCase() === 'L';
	} catch (erro) { valor = false; }
	cache.set(cnpj, { em: Date.now(), valor });
	return valor;
}

module.exports = { SISTEMA, EMPRESA, sistema, empresaDoLogin, regras, colunasExistentes, livraria };
