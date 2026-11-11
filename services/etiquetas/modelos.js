/*
 * Leitura e gravação dos modelos de etiqueta (publico.etiqueta_modelo). Validação em services/etiquetas/layout.js.
 */
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const gabaritos = require('./gabaritos');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/etiqueta_filtros');

const PUB = () => bancoEmpresa.banco('publico');
const XLOG = () => bancoEmpresa.banco('xlog');
const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });

/** Data e hora locais da API (o relógio do MySQL pode estar em outro fuso, como no container do demo). */
function agora() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const json = (t, padrao) => { try { return JSON.parse(t); } catch (e) { return padrao; } };

/** Linha do banco → objeto da API. */
function paraApi(r, { comLayout = true } = {}) {
	if (!r) return null;
	const midia = json(r.MIDIA, null);
	const layout = comLayout ? json(r.LAYOUT, { versao: 1, elementos: [] }) : undefined;
	const g = r.GABARITO ? gabaritos.PORCHAVE[r.GABARITO] : null;
	return {
		id: r.ID, nome: r.NOME, descricao: r.DESCRICAO || '', origem: r.ORIGEM, unidade: r.UNIDADE, gabarito: r.GABARITO || null,
		gabarito_nome: g ? g.nome : (midia ? `Personalizado ${midia.etiqueta.largura} × ${midia.etiqueta.altura} mm` : ''),
		midia, ...(comLayout ? { layout } : { elementos: (json(r.LAYOUT, { elementos: [] }).elementos || []).length }),
		ajuste_x: Number(r.AJUSTE_X_MM) || 0, ajuste_y: Number(r.AJUSTE_Y_MM) || 0, volumes_produto: r.VOLUMES_PRODUTO || 'N',
		filial: r.FILIAL === null || r.FILIAL === undefined ? null : Number(r.FILIAL), filial_nome: r.FILIAL_NOME || null,
		padrao: r.PADRAO, sistema: r.SISTEMA, chave_sistema: r.CHAVE_SISTEMA || null, modelo_origem_id: r.MODELO_ORIGEM_ID || null,
		ativo: r.ATIVO, usuario_cadastro: r.USUARIO_CADASTRO || null, data_cadastro: r.DATA_CADASTRO || null,
		usuario_alteracao: r.USUARIO_ALTERACAO || null, data_alteracao: r.DATA_ALTERACAO || null,
		emissoes: r.EMISSOES !== undefined ? Number(r.EMISSOES) || 0 : undefined,
	};
}

const COLUNAS = () => `m.ID, m.NOME, m.DESCRICAO, m.ORIGEM, m.UNIDADE, m.GABARITO, m.MIDIA, m.LAYOUT, m.AJUSTE_X_MM, m.AJUSTE_Y_MM, m.VOLUMES_PRODUTO,
	m.FILIAL, m.PADRAO, m.SISTEMA, m.CHAVE_SISTEMA, m.MODELO_ORIGEM_ID, m.ATIVO, m.USUARIO_CADASTRO,
	DATE_FORMAT(m.DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') DATA_CADASTRO, m.USUARIO_ALTERACAO, DATE_FORMAT(m.DATA_ALTERACAO, '%Y-%m-%d %H:%i:%s') DATA_ALTERACAO,
	(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL) FROM ${bancoEmpresa.banco('principal')}.empresas e WHERE e.FILIAL = m.FILIAL) FILIAL_NOME`;

async function ler(id, transaction) {
	const [r] = await consultar(`SELECT ${COLUNAS()} FROM ${PUB()}.etiqueta_modelo m WHERE m.ID = :id`, { id: Number(id) || 0 }, transaction);
	return paraApi(r);
}

const ORDENS = { nome: 'm.NOME', origem: 'm.ORIGEM', unidade: 'm.UNIDADE', gabarito: 'm.GABARITO', data_alteracao: 'm.DATA_ALTERACAO', id: 'm.ID' };

/**
 * Listagem: texto (nome/descrição), origem, unidade, ativo (S/N/'' = todos; padrão S), sistema (S/N), padrao, filial
 * (modelos da empresa + os de todas), filiaisPermitidas (null = todas) para não listar modelo de empresa não liberada.
 */
async function listar(f = {}, filiaisPermitidas = null) {
	const where = ['1 = 1'];
	const r = {};
	if (f.texto) { where.push('(m.NOME LIKE :texto OR m.DESCRICAO LIKE :texto)'); r.texto = `%${String(f.texto).trim()}%`; }
	if (f.origem) { where.push('m.ORIGEM IN (:origens)'); r.origens = String(f.origem).toUpperCase().split(',').filter(Boolean); }
	if (f.unidade) { where.push('m.UNIDADE IN (:unidades)'); r.unidades = String(f.unidade).toUpperCase().split(',').filter(Boolean); }
	const ativo = f.ativo === undefined ? 'S' : String(f.ativo).toUpperCase();
	if (ativo === 'S' || ativo === 'N') { where.push('m.ATIVO = :ativo'); r.ativo = ativo; }
	if (f.sistema === 'S' || f.sistema === 'N') { where.push('m.SISTEMA = :sistema'); r.sistema = f.sistema; }
	if (f.padrao === 'S') where.push("m.PADRAO = 'S'");
	if (f.filial) { where.push('(m.FILIAL IS NULL OR m.FILIAL = :filial)'); r.filial = Number(f.filial) || 0; }
	if (filiaisPermitidas) {
		where.push(filiaisPermitidas.length ? '(m.FILIAL IS NULL OR m.FILIAL IN (:permitidas))' : 'm.FILIAL IS NULL');
		r.permitidas = filiaisPermitidas.length ? filiaisPermitidas : [-1];
	}
	if (f.codigos) { where.push('m.ID IN (:codigos)'); r.codigos = String(f.codigos).split(',').map(Number).filter((n) => n > 0); if (!r.codigos.length) r.codigos = [-1]; }
	// Filtro avançado (catálogo em controllers/geral/etiqueta_filtros.js; ErroFiltro → 422 no controller)
	if (f.avancado) {
		const compilado = compilar(f.avancado, filtros.campos(), { permitido: () => true });
		if (compilado.sql) { where.push(compilado.sql); Object.assign(r, compilado.repl); }
	}
	const cond = where.join(' AND ');
	// Colunas escolhidas na grid que não estão na listagem base (devolvidas como col_<chave>)
	const catalogoColunas = filtros.colunas();
	const extras = f.colunas ? colunasGrid.colunasValidas(catalogoColunas, f.colunas) : [];
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PUB()}.etiqueta_modelo m WHERE ${cond}`, r);
	if (String(f.somente_total) === '1') return { total: Number(total), data: [] };

	let ordem = "m.ORIGEM, m.PADRAO = 'S' DESC, m.NOME";
	try {
		const pedida = JSON.parse(f.ordem || '[]')[0];
		const direcao = String(pedida && pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const extra = pedida && colunasGrid.ordemDa(catalogoColunas, extras, pedida.campo);
		if (pedida && ORDENS[pedida.campo]) ordem = `${ORDENS[pedida.campo]} ${direcao}, m.ID`;
		else if (extra) ordem = `${extra} ${direcao}, m.NOME`;
	} catch (e) { /* ordem padrão */ }
	const limite = parseInt(f.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(f.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${COLUNAS()},
			(SELECT COUNT(*) FROM ${XLOG()}.etiqueta_emissao x WHERE x.MODELO_ID = m.ID) EMISSOES${colunasGrid.selectExtra(catalogoColunas, extras)}
		FROM ${PUB()}.etiqueta_modelo m WHERE ${cond} ORDER BY ${ordem}${pagina}`, r);
	const colunasExtras = extras.filter((c) => catalogoColunas[c].sql);
	return {
		total: Number(total),
		data: linhas.map((l) => {
			const m = paraApi(l, { comLayout: f.layout === '1' });
			colunasExtras.forEach((c) => { m[`col_${c}`] = l[`col_${c}`] === undefined ? null : l[`col_${c}`]; });
			return m;
		}),
	};
}

/** Nome já usado na mesma origem (sem diferenciar maiúsculas; a coluna também não diferencia). */
async function nomeRepetido(nome, origem, id, transaction) {
	const [r] = await consultar(`SELECT ID FROM ${PUB()}.etiqueta_modelo WHERE NOME = :nome AND ORIGEM = :origem AND ID <> :id LIMIT 1`, { nome, origem, id: Number(id) || 0 }, transaction);
	return !!r;
}

/** Nomes já usados por origem ({ PEDIDO: Set, ... }), para a importação dar nome livre a cada modelo. */
async function nomesPorOrigem(origens, transaction) {
	const lista = [...new Set(origens)].filter(Boolean);
	const mapa = Object.fromEntries(lista.map((o) => [o, new Set()]));
	if (!lista.length) return mapa;
	const linhas = await consultar(`SELECT NOME, ORIGEM FROM ${PUB()}.etiqueta_modelo WHERE ORIGEM IN (:origens)`, { origens: lista }, transaction);
	linhas.forEach((l) => mapa[l.ORIGEM] && mapa[l.ORIGEM].add(l.NOME));
	return mapa;
}

/** Desmarca o padrão dos outros modelos da mesma origem e empresa (um padrão por origem + empresa). */
async function unicoPadrao(id, origem, filial, transaction) {
	await executar(`UPDATE ${PUB()}.etiqueta_modelo SET PADRAO = 'N' WHERE ORIGEM = :origem AND FILIAL <=> :filial AND ID <> :id AND PADRAO = 'S'`, { origem, filial, id }, transaction);
}

async function incluir(d, usuario, transaction) {
	const [id] = await publico.query(`INSERT INTO ${PUB()}.etiqueta_modelo
		(NOME, DESCRICAO, ORIGEM, UNIDADE, GABARITO, MIDIA, LAYOUT, AJUSTE_X_MM, AJUSTE_Y_MM, VOLUMES_PRODUTO, FILIAL, PADRAO, SISTEMA, MODELO_ORIGEM_ID, ATIVO,
		 USUARIO_CADASTRO, DATA_CADASTRO, USUARIO_ALTERACAO, DATA_ALTERACAO)
		VALUES (:nome, :descricao, :origem, :unidade, :gabarito, :midia, :layout, :ajuste_x, :ajuste_y, :volumes_produto, :filial, :padrao, 'N', :modelo_origem_id, :ativo,
		 :usuario, :agora, :usuario, :agora)`, {
		replacements: { ...d, midia: JSON.stringify(d.midia), layout: JSON.stringify(d.layout), modelo_origem_id: d.modelo_origem_id || null, usuario: Number(usuario) || null, agora: agora() },
		type: QueryTypes.INSERT, transaction,
	});
	if (d.padrao === 'S') await unicoPadrao(id, d.origem, d.filial, transaction);
	return id;
}

/** Alteração; no modelo do sistema só padrão, ativo, empresa e ajuste X/Y (o layout fica como o da semente). */
async function alterar(id, d, usuario, sistema, transaction) {
	const campos = sistema
		? 'AJUSTE_X_MM = :ajuste_x, AJUSTE_Y_MM = :ajuste_y, PADRAO = :padrao, ATIVO = :ativo, FILIAL = :filial'
		: `NOME = :nome, DESCRICAO = :descricao, ORIGEM = :origem, UNIDADE = :unidade, GABARITO = :gabarito, MIDIA = :midia, LAYOUT = :layout,
		   AJUSTE_X_MM = :ajuste_x, AJUSTE_Y_MM = :ajuste_y, VOLUMES_PRODUTO = :volumes_produto, FILIAL = :filial, PADRAO = :padrao, ATIVO = :ativo`;
	await executar(`UPDATE ${PUB()}.etiqueta_modelo SET ${campos}, USUARIO_ALTERACAO = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`, {
		...d, midia: JSON.stringify(d.midia), layout: JSON.stringify(d.layout), usuario: Number(usuario) || null, id, agora: agora(),
	}, transaction);
	if (d.padrao === 'S') await unicoPadrao(id, d.origem, d.filial, transaction);
}

async function emissoesDoModelo(id) {
	const [r] = await consultar(`SELECT COUNT(*) qtd FROM ${XLOG()}.etiqueta_emissao WHERE MODELO_ID = :id`, { id });
	return Number(r.qtd) || 0;
}

async function excluir(id, transaction) {
	await executar(`DELETE FROM ${PUB()}.etiqueta_modelo WHERE ID = :id AND SISTEMA = 'N'`, { id }, transaction);
}

/** Modelo padrão da origem para a empresa (o da empresa vence o de todas), ativo. */
async function padraoDaOrigem(origem, filial) {
	const [r] = await consultar(`SELECT ${COLUNAS()} FROM ${PUB()}.etiqueta_modelo m
		WHERE m.ORIGEM = :origem AND m.PADRAO = 'S' AND m.ATIVO = 'S' AND (m.FILIAL IS NULL OR m.FILIAL = :filial)
		ORDER BY m.FILIAL IS NULL, m.ID LIMIT 1`, { origem, filial: Number(filial) || 0 });
	return paraApi(r);
}

module.exports = { agora, ler, listar, incluir, alterar, excluir, nomeRepetido, nomesPorOrigem, emissoesDoModelo, padraoDaOrigem, paraApi, executar, consultar };
