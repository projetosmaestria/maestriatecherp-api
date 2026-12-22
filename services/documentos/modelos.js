const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const html = require('./html_seguro');
const motor = require('./motor');
const catalogo = require('./catalogo');
const importacao = require('./importacao_desktop');
const filtros = require('../../controllers/geral/documento_modelo_filtros');

/*
 * Parâmetros > Modelos de documentos (SAX Web): regras do cadastro, sem HTTP. Tabelas só da web, em
 * ${DB_PREFIX}_principal (scripts_banco/script_modelos_documentos.sql): documento_modelo, documento_modelo_versao
 * (cada gravação guarda a anterior) e documento_modelo_usuario (liberação por usuário, como a
 * principal.usuario_configuracao_impressao do desktop). Os modelos do desktop (publico.config_impressao) não são
 * alterados: só lidos na importação.
 *
 *   - descrição obrigatória (até 100), sem repetir no mesmo tipo e empresa (sem diferenciar maiúsculas);
 *   - empresa 0 = todas; outra empresa só se liberada ao usuário (Liberação de filial); modelo de empresa não
 *     liberada responde 404;
 *   - um padrão por tipo e empresa (o padrão de uma empresa vale antes do de "todas"); modelo inativo não é padrão;
 *   - quem não é supervisor só usa os modelos liberados a ele (ou "liberado para todos"), como no desktop;
 *   - conteúdo limpo (html_seguro.js) e conferido pelo motor (variáveis do catálogo, repetições e condições);
 *   - exclusão tudo ou nada: o modelo padrão ativo não é excluído (409 → inativar ou definir outro padrão).
 */

class ErroModelo extends Error {
	constructor(tipo, mensagem, detalhes = {}) { super(mensagem); this.tipo = tipo; this.detalhes = detalhes; }
}

const P = () => bancoEmpresa.prefixo();
const T = () => `${P()}_principal.documento_modelo`;
const TV = () => `${P()}_principal.documento_modelo_versao`;
const TU = () => `${P()}_principal.documento_modelo_usuario`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, type, transaction) => db_principal.query(sql, { replacements, type, transaction });
const n = (v) => Number(v) || 0;
/** Tipos de documento do catálogo por extenso, para as mensagens: "orçamento de venda, ... ou devolução de venda". */
function listaTipos() {
	const nomes = Object.values(catalogo.TIPOS).map((x) => x.nome.toLowerCase());
	return nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} ou ${nomes[nomes.length - 1]}` : nomes.join('');
}
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const codigoReal = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const ehSupervisor = (req) => !!(req && (req.restrito || helper.ehSupervisor(req.supervisor)));
const TAMANHO = { descricao: 100, total: 6 * 1024 * 1024, versoes: 50 };
const sim = (v) => ['S', true, 'true', 1, '1'].includes(v);
// Fora do plano básico (emojis): a tabela é utf8 e a fonte do PDF não os desenha
const semEmoji = (s) => String(s || '').replace(/[\u{10000}-\u{10FFFF}]/gu, '');

// ------------------------------------------------------------------------------------------------ leitura

const CAMPOS = () => `m.ID id, m.TIPO tipo, TRIM(m.DESCRICAO) descricao, m.FILIAL filial, m.PADRAO padrao, m.ATIVO ativo, m.LIBERADO_TODOS todos,
	m.VERSAO versao, m.ORIGEM origem, m.ORIGEM_ID origem_id, DATE_FORMAT(m.CRIADO_EM, '%Y-%m-%d %H:%i') criado_em, DATE_FORMAT(m.ATUALIZADO_EM, '%Y-%m-%d %H:%i') atualizado_em,
	COALESCE(NULLIF(TRIM(u.APELIDO), ''), TRIM(u.NOME)) atualizado_por, COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) criado_por,
	IF(m.FILIAL = 0, 'Todas as empresas', COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL))) empresa_nome,
	${filtros.SQL.USUARIOS()} usuarios`;
const DE = () => `FROM ${T()} m LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = m.FILIAL AND m.FILIAL > 0
	LEFT JOIN ${P()}_publico.cad_vend u ON u.CODIGO = m.ATUALIZADO_POR LEFT JOIN ${P()}_publico.cad_vend c ON c.CODIGO = m.CRIADO_POR`;

function formatar(l) {
	const tipo = catalogo.TIPOS[l.tipo];
	const usuarios = n(l.usuarios);
	const { conteudo, cabecalho, rodape, pagina, ...resto } = l;
	const saida = {
		...resto, codigo: helper.verificarCodificarPk(l.id), id: n(l.id), filial: n(l.filial), tipo_nome: tipo ? tipo.nome : l.tipo,
		padrao: l.padrao === 'S', ativo: l.ativo !== 'N', todos: l.todos === 'S', versao: n(l.versao) || 1, usuarios,
		origem_nome: filtros.ORIGENS[l.origem] || filtros.ORIGENS.web, origem_id: n(l.origem_id) || null,
		liberacao_texto: l.todos === 'S' ? 'Todos os usuários' : (usuarios ? `${usuarios} ${usuarios === 1 ? 'usuário' : 'usuários'}` : 'Só supervisores'),
	};
	if (conteudo !== undefined) {
		Object.assign(saida, { conteudo: conteudo || '', cabecalho: cabecalho || '', rodape: rodape || '', pagina: motor.pagina(pagina) });
		saida.pendentes = [...motor.pendentes(saida.conteudo), ...motor.pendentes(saida.cabecalho), ...motor.pendentes(saida.rodape)];
	}
	return saida;
}

async function lerSemFilial(id, { conteudo = true } = {}) {
	const extra = conteudo ? ', m.CONTEUDO conteudo, m.CABECALHO cabecalho, m.RODAPE rodape, m.PAGINA pagina' : '';
	const [l] = await consultar(`SELECT ${CAMPOS()}${extra} ${DE()} WHERE m.ID = :id`, { id: n(id) });
	return l ? formatar(l) : null;
}

const empresaVisivel = async (req, filial) => n(filial) === 0 || filiais.liberada(req, filial);

/** Modelo visível ao usuário (empresa "todas" ou liberada) ou ErroModelo('nao_encontrado'). */
async function ler(req, id) {
	const m = await lerSemFilial(codigoReal(id));
	if (!m || !(await empresaVisivel(req, m.filial))) throw new ErroModelo('nao_encontrado', 'Modelo de documento não encontrado (ou de empresa não liberada para você).');
	return m;
}

async function usuariosLiberados(id) {
	return consultar(`SELECT mu.USUARIO_ID codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) nome, TRIM(v.APELIDO) apelido
		FROM ${TU()} mu LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = mu.USUARIO_ID WHERE mu.MODELO_ID = :id ORDER BY nome`, { id: n(id) });
}

async function detalhar(req, id) {
	const m = await ler(req, id);
	const [usuarios, [{ versoes }]] = await Promise.all([usuariosLiberados(m.id), consultar(`SELECT COUNT(*) versoes FROM ${TV()} WHERE MODELO_ID = :id`, { id: m.id })]);
	return { ...m, usuarios_liberados: usuarios.map((u) => ({ codigo: n(u.codigo), nome: t(u.nome) || `Usuário ${u.codigo}`, apelido: t(u.apelido) })), versoes: n(versoes) };
}

// ---------------------------------------------------------------------------------------------- listagem

const ORDENACOES = { codigo: 'm.ID', descricao: 'm.DESCRICAO', tipo: 'm.TIPO', empresa: 'm.FILIAL', padrao: 'm.PADRAO', situacao: 'm.ATIVO', atualizado_em: 'm.ATUALIZADO_EM', versao: 'm.VERSAO' };

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, m.DESCRICAO ASC, m.ID ASC`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, m.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'm.TIPO ASC, m.DESCRICAO ASC, m.ID ASC';
}

async function condicaoFilial(req) {
	const lista = await filiais.permitidas(req);
	if (lista === null) return '';
	return ` AND (m.FILIAL = 0${lista.length ? ` OR m.FILIAL IN (${lista.join(',')})` : ''})`;
}

/** Listagem: texto, tipo (vários), filial, situação (A/I), padrao (S/N), filtro avançado, colunas, ordem e página. */
async function listar(req, q) {
	const where = [];
	const repl = {};
	const palavras = t(q.texto).split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const partes = palavras.map((p, i) => { repl[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; return `m.DESCRICAO LIKE :p${i}`; });
		let cond = `(${partes.join(' AND ')})`;
		if (palavras.length === 1 && /^\d+$/.test(palavras[0])) { repl.codigoTexto = codigoReal(palavras[0]); cond = `(${cond} OR m.ID = :codigoTexto)`; }
		where.push(cond);
	}
	const tipos = t(q.tipo).split(',').map(t).filter((x) => catalogo.TIPOS[x]);
	if (tipos.length) { where.push('m.TIPO IN (:tipos)'); repl.tipos = tipos; }
	if (/^\d+$/.test(t(q.filial))) { where.push('m.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (['A', 'I'].includes(t(q.situacao))) { where.push('m.ATIVO = :ativo'); repl.ativo = t(q.situacao) === 'A' ? 'S' : 'N'; }
	if (['S', 'N'].includes(t(q.padrao))) { where.push('m.PADRAO = :padrao'); repl.padrao = t(q.padrao); }
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_principal.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroModelo('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = `WHERE 1 = 1 ${where.length ? `AND ${where.join(' AND ')}` : ''}${await condicaoFilial(req)}`;
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${T()} m ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: n(total) };
	const cat = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(cat, q.colunas).filter((c) => cat[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${cat[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS()}${selectExtras} ${DE()} ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total: n(total), data: linhas.map(formatar) };
}

// ---------------------------------------------------------------------------------------------- gravação

/** Confere o que veio da tela; lança ErroModelo('invalido') com todos os problemas. */
async function validar(req, corpo = {}, atual = null) {
	const tipo = t(corpo.tipo) || (atual && atual.tipo);
	const area = (k) => semEmoji(html.limpar(String(corpo[k] ?? '')));
	const dados = {
		descricao: semEmoji(t(corpo.descricao).replace(/\s+/g, ' ')),
		tipo,
		filial: corpo.filial === undefined || corpo.filial === null || corpo.filial === '' ? 0 : codigoReal(corpo.filial),
		ativo: corpo.ativo === undefined || corpo.ativo === null || corpo.ativo === '' ? (atual ? atual.ativo : true) : sim(corpo.ativo),
		todos: corpo.todos === undefined ? (atual ? atual.todos : false) : sim(corpo.todos),
		conteudo: area('conteudo'), cabecalho: area('cabecalho'), rodape: area('rodape'),
		pagina: motor.pagina(corpo.pagina),
		usuarios: corpo.usuarios === undefined ? null : [...new Set((Array.isArray(corpo.usuarios) ? corpo.usuarios : String(corpo.usuarios).split(',')).map(codigoReal).filter(Boolean))],
		origem: ['web', 'desktop', 'arquivo'].includes(t(corpo.origem)) ? t(corpo.origem) : (atual ? atual.origem : 'web'),
		origem_id: n(corpo.origem_id) || (atual ? atual.origem_id : null) || null,
	};
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição do modelo.');
	else if (dados.descricao.length > TAMANHO.descricao) problemas.push(`A descrição deve ter até ${TAMANHO.descricao} caracteres.`);
	if (!catalogo.TIPOS[tipo]) problemas.push(`Escolha o tipo de documento (${listaTipos()}).`);
	else if (atual && atual.tipo !== tipo) problemas.push('O tipo de documento não muda depois de criado: duplique o modelo e escolha o outro tipo.');
	if (dados.filial) {
		const [e] = await consultar(`SELECT FILIAL FROM ${P()}_principal.empresas WHERE FILIAL = :f`, { f: dados.filial });
		if (!e) problemas.push(`A empresa ${dados.filial} não existe.`);
		else if (!(await filiais.liberada(req, dados.filial))) problemas.push(`A empresa ${dados.filial} não está liberada para você (Cadastros > Colaboradores > Liberação de filial).`);
	}
	if (!html.textoPuro(dados.conteudo) && !/<img\b/.test(dados.conteudo)) problemas.push('Escreva o texto do documento.');
	const tamanho = dados.conteudo.length + dados.cabecalho.length + dados.rodape.length;
	if (tamanho > TAMANHO.total) problemas.push(`O modelo ficou com ${(tamanho / 1048576).toFixed(1).replace('.', ',')} MB: o limite é 6 MB. Use imagens menores.`);
	if (catalogo.TIPOS[tipo]) {
		problemas.push(...motor.validar(dados.conteudo, tipo, { area: 'corpo' }));
		problemas.push(...motor.validar(dados.cabecalho, tipo, { area: 'cabecalho' }));
		problemas.push(...motor.validar(dados.rodape, tipo, { area: 'rodape' }));
	}
	if (dados.usuarios && dados.usuarios.length) {
		const achados = await consultar(`SELECT CODIGO c FROM ${P()}_publico.cad_vend WHERE CODIGO IN (:lista)`, { lista: dados.usuarios });
		const existe = new Set(achados.map((a) => n(a.c)));
		const faltam = dados.usuarios.filter((u) => !existe.has(u));
		if (faltam.length) problemas.push(`Usuário(s) não encontrado(s): ${faltam.join(', ')}.`);
	}
	if (!problemas.length) {
		const [repetido] = await consultar(`SELECT ID id FROM ${T()} WHERE TIPO = :tipo AND FILIAL = :filial AND UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND ID <> :id LIMIT 1`,
			{ tipo, filial: dados.filial, descricao: dados.descricao, id: atual ? atual.id : 0 });
		if (repetido) problemas.push(`Já existe o modelo "${dados.descricao}" deste tipo nesta empresa (código ${helper.verificarCodificarPk(repetido.id)}).`);
	}
	if (problemas.length) throw new ErroModelo('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

async function gravarUsuarios(id, usuarios, transaction) {
	if (!usuarios) return;
	await executar(`DELETE FROM ${TU()} WHERE MODELO_ID = :id`, { id }, QueryTypes.DELETE, transaction);
	for (const u of usuarios) await executar(`INSERT IGNORE INTO ${TU()} (MODELO_ID, USUARIO_ID) VALUES (:id, :u)`, { id, u }, QueryTypes.INSERT, transaction);
}

async function incluir(req, corpo) {
	const d = await validar(req, corpo);
	const id = await db_principal.transaction(async (transaction) => {
		const [novo] = await executar(`INSERT INTO ${T()} (TIPO, DESCRICAO, FILIAL, PADRAO, ATIVO, LIBERADO_TODOS, CONTEUDO, CABECALHO, RODAPE, PAGINA, VERSAO, ORIGEM, ORIGEM_ID,
			CRIADO_EM, CRIADO_POR, ATUALIZADO_EM, ATUALIZADO_POR) VALUES (:tipo, :descricao, :filial, 'N', :ativo, :todos, :conteudo, :cabecalho, :rodape, :pagina, 1, :origem, :origem_id,
			NOW(), :usuario, NOW(), :usuario)`, {
			...d, ativo: d.ativo ? 'S' : 'N', todos: d.todos ? 'S' : 'N', pagina: JSON.stringify(d.pagina), usuario: n(req.userId),
		}, QueryTypes.INSERT, transaction);
		await gravarUsuarios(novo, d.usuarios, transaction);
		// O primeiro modelo ativo do tipo e da empresa já entra como padrão
		const [outro] = await consultar(`SELECT ID FROM ${T()} WHERE TIPO = :tipo AND FILIAL = :filial AND PADRAO = 'S' AND ID <> :id LIMIT 1`, { tipo: d.tipo, filial: d.filial, id: novo }, transaction);
		if (!outro && d.ativo) await executar(`UPDATE ${T()} SET PADRAO = 'S' WHERE ID = :id`, { id: novo }, QueryTypes.UPDATE, transaction);
		return novo;
	});
	return detalhar(req, id);
}

/** Guarda a versão atual antes de gravar por cima (mantém as últimas 50). */
async function guardarVersao(atual, usuario, transaction) {
	const [l] = await consultar(`SELECT VERSAO, DESCRICAO, CONTEUDO, CABECALHO, RODAPE, PAGINA, ATUALIZADO_EM, ATUALIZADO_POR FROM ${T()} WHERE ID = :id`, { id: atual.id }, transaction);
	await executar(`INSERT INTO ${TV()} (MODELO_ID, VERSAO, DESCRICAO, CONTEUDO, CABECALHO, RODAPE, PAGINA, GRAVADO_EM, GRAVADO_POR)
		VALUES (:id, :versao, :descricao, :conteudo, :cabecalho, :rodape, :pagina, IFNULL(:em, NOW()), :por)`, {
		id: atual.id, versao: n(l.VERSAO) || 1, descricao: l.DESCRICAO, conteudo: l.CONTEUDO, cabecalho: l.CABECALHO, rodape: l.RODAPE, pagina: l.PAGINA,
		em: l.ATUALIZADO_EM || null, por: n(l.ATUALIZADO_POR) || n(usuario),
	}, QueryTypes.INSERT, transaction);
	const antigas = await consultar(`SELECT ID FROM ${TV()} WHERE MODELO_ID = :id ORDER BY VERSAO DESC, ID DESC LIMIT 1000 OFFSET ${TAMANHO.versoes}`, { id: atual.id }, transaction);
	if (antigas.length) await executar(`DELETE FROM ${TV()} WHERE ID IN (:lista)`, { lista: antigas.map((a) => a.ID) }, QueryTypes.DELETE, transaction);
}

/** Devolve { antes, depois } para o log. */
async function alterar(req, id, corpo) {
	const antes = await detalhar(req, id);
	const d = await validar(req, corpo, antes);
	await db_principal.transaction(async (transaction) => {
		const mudouConteudo = d.conteudo !== antes.conteudo || d.cabecalho !== antes.cabecalho || d.rodape !== antes.rodape
			|| JSON.stringify(d.pagina) !== JSON.stringify(antes.pagina) || d.descricao !== antes.descricao;
		if (mudouConteudo) await guardarVersao(antes, req.userId, transaction);
		await executar(`UPDATE ${T()} SET DESCRICAO = :descricao, FILIAL = :filial, ATIVO = :ativo, LIBERADO_TODOS = :todos, CONTEUDO = :conteudo, CABECALHO = :cabecalho,
			RODAPE = :rodape, PAGINA = :pagina, VERSAO = VERSAO + :inc, ORIGEM = :origem, ORIGEM_ID = :origem_id,
			PADRAO = IF(:ativo = 'N' OR :filial <> FILIAL, 'N', PADRAO), ATUALIZADO_EM = NOW(), ATUALIZADO_POR = :usuario WHERE ID = :id`, {
			...d, ativo: d.ativo ? 'S' : 'N', todos: d.todos ? 'S' : 'N', pagina: JSON.stringify(d.pagina), inc: mudouConteudo ? 1 : 0, usuario: n(req.userId), id: antes.id,
		}, QueryTypes.UPDATE, transaction);
		await gravarUsuarios(antes.id, d.usuarios, transaction);
	});
	return { antes, depois: await detalhar(req, antes.id) };
}

/** Exclui os modelos (vírgula), tudo ou nada: o padrão ativo não é excluído. Devolve os excluídos. */
async function excluir(req, ids) {
	const codigos = [...new Set(String(ids || '').split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroModelo('invalido', 'Informe os modelos a excluir.');
	const registros = [];
	const faltando = [];
	for (const c of codigos) {
		const m = await lerSemFilial(c, { conteudo: false });
		if (m && (await empresaVisivel(req, m.filial))) registros.push(m); else faltando.push(c);
	}
	if (faltando.length) throw new ErroModelo('nao_encontrado', `Modelo(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);
	const bloqueados = registros.filter((r) => r.padrao && r.ativo).map((r) => ({ codigo: r.codigo, nome: r.descricao, motivo: `é o modelo padrão de ${r.tipo_nome.toLowerCase()} (${r.empresa_nome})` }));
	if (bloqueados.length) {
		throw new ErroModelo('em_uso', `Nenhum modelo foi excluído. ${bloqueados.map((b) => `"${b.nome}" ${b.motivo}`).join('; ')}. Defina outro modelo como padrão ou inative este (Editar > desligue "Modelo ativo"); depois ele pode ser excluído. Desmarque os modelos padrão para excluir os demais.`, { bloqueados, sugestao: 'inativar' });
	}
	await db_principal.transaction(async (transaction) => {
		await executar(`DELETE FROM ${TU()} WHERE MODELO_ID IN (:codigos)`, { codigos }, QueryTypes.DELETE, transaction);
		await executar(`DELETE FROM ${TV()} WHERE MODELO_ID IN (:codigos)`, { codigos }, QueryTypes.DELETE, transaction);
		await executar(`DELETE FROM ${T()} WHERE ID IN (:codigos)`, { codigos }, QueryTypes.DELETE, transaction);
	});
	return registros;
}

/** Marca como padrão do tipo e da empresa (tira o padrão dos outros). Devolve { antes, depois }. */
async function definirPadrao(req, id) {
	const antes = await ler(req, id);
	if (!antes.ativo) throw new ErroModelo('invalido', 'Modelo inativo não pode ser o padrão: ative-o antes.', { erros: ['Modelo inativo não pode ser o padrão.'] });
	const anteriores = await consultar(`SELECT ID id, TRIM(DESCRICAO) descricao FROM ${T()} WHERE TIPO = :tipo AND FILIAL = :filial AND PADRAO = 'S' AND ID <> :id`, { tipo: antes.tipo, filial: antes.filial, id: antes.id });
	await db_principal.transaction(async (transaction) => {
		await executar(`UPDATE ${T()} SET PADRAO = 'N' WHERE TIPO = :tipo AND FILIAL = :filial AND ID <> :id`, { tipo: antes.tipo, filial: antes.filial, id: antes.id }, QueryTypes.UPDATE, transaction);
		await executar(`UPDATE ${T()} SET PADRAO = 'S' WHERE ID = :id`, { id: antes.id }, QueryTypes.UPDATE, transaction);
	});
	return { antes, depois: await ler(req, antes.id), anteriores };
}

async function versoes(req, id) {
	const m = await ler(req, id);
	const lista = await consultar(`SELECT v.VERSAO versao, TRIM(v.DESCRICAO) descricao, DATE_FORMAT(v.GRAVADO_EM, '%Y-%m-%d %H:%i') gravado_em,
		COALESCE(NULLIF(TRIM(u.APELIDO), ''), TRIM(u.NOME)) gravado_por, LENGTH(v.CONTEUDO) tamanho
		FROM ${TV()} v LEFT JOIN ${P()}_publico.cad_vend u ON u.CODIGO = v.GRAVADO_POR WHERE v.MODELO_ID = :id ORDER BY v.VERSAO DESC, v.ID DESC`, { id: m.id });
	return { atual: { versao: m.versao, atualizado_em: m.atualizado_em, atualizado_por: m.atualizado_por }, versoes: lista.map((v) => ({ ...v, versao: n(v.versao), tamanho: n(v.tamanho) })) };
}

async function lerVersao(req, id, versao) {
	const m = await ler(req, id);
	const [v] = await consultar(`SELECT VERSAO versao, DESCRICAO descricao, CONTEUDO conteudo, CABECALHO cabecalho, RODAPE rodape, PAGINA pagina FROM ${TV()}
		WHERE MODELO_ID = :id AND VERSAO = :versao ORDER BY ID DESC LIMIT 1`, { id: m.id, versao: n(versao) });
	if (!v) throw new ErroModelo('nao_encontrado', `A versão ${n(versao)} deste modelo não foi encontrada.`);
	return { modelo: m, versao: { ...v, versao: n(v.versao), pagina: motor.pagina(v.pagina) } };
}

/** Volta o modelo para uma versão guardada (a atual vira versão também). */
async function restaurar(req, id, versao) {
	const { modelo, versao: v } = await lerVersao(req, id, versao);
	return alterar(req, modelo.codigo, {
		descricao: modelo.descricao, tipo: modelo.tipo, filial: modelo.filial, ativo: modelo.ativo, todos: modelo.todos,
		conteudo: v.conteudo, cabecalho: v.cabecalho, rodape: v.rodape, pagina: v.pagina,
	});
}

// ------------------------------------------------------------------------------------- uso por outras telas

/** Modelos que o usuário pode usar no tipo e na empresa (ativos, liberados), o padrão primeiro. */
async function disponiveis(req, tipo, filial) {
	if (!catalogo.TIPOS[tipo]) return [];
	const repl = { tipo, filial: n(filial), usuario: n(req.userId) };
	const liberacao = ehSupervisor(req) ? '' : `AND (m.LIBERADO_TODOS = 'S' OR EXISTS (SELECT 1 FROM ${TU()} mu WHERE mu.MODELO_ID = m.ID AND mu.USUARIO_ID = :usuario))`;
	const linhas = await consultar(`SELECT ${CAMPOS()} ${DE()} WHERE m.TIPO = :tipo AND m.ATIVO = 'S' AND m.FILIAL IN (0, :filial) ${liberacao}
		ORDER BY m.PADRAO = 'S' AND m.FILIAL = :filial DESC, m.PADRAO = 'S' DESC, m.FILIAL DESC, m.DESCRICAO`, repl).catch((erro) => {
		if (erro && erro.parent && erro.parent.errno === 1146) return []; // base sem o script
		throw erro;
	});
	return linhas.map(formatar);
}

/** Empresas com algum modelo do tipo que o usuário pode usar: [filial] (0 = modelo de todas as empresas). */
async function empresasComModelo(req, tipo) {
	const liberacao = ehSupervisor(req) ? '' : `AND (m.LIBERADO_TODOS = 'S' OR EXISTS (SELECT 1 FROM ${TU()} mu WHERE mu.MODELO_ID = m.ID AND mu.USUARIO_ID = :usuario))`;
	const linhas = await consultar(`SELECT DISTINCT m.FILIAL f FROM ${T()} m WHERE m.TIPO = :tipo AND m.ATIVO = 'S' ${liberacao}`, { tipo, usuario: n(req.userId) }).catch((erro) => {
		if (erro && erro.parent && erro.parent.errno === 1146) return []; // base sem o script
		throw erro;
	});
	return linhas.map((l) => n(l.f));
}

/** Modelo escolhido (ou o padrão) para imprimir; lança ErroModelo se não houver ou não for liberado. */
async function escolher(req, tipo, filial, id) {
	const lista = await disponiveis(req, tipo, filial);
	const real = codigoReal(id);
	const m = real ? lista.find((x) => x.id === real) : lista[0];
	if (!m) {
		throw new ErroModelo(real ? 'nao_encontrado' : 'sem_modelo', real
			? 'O modelo escolhido não existe, está inativo, é de outra empresa ou não está liberado para você.'
			: `Nenhum modelo de ${catalogo.TIPOS[tipo].nome.toLowerCase()} liberado para você nesta empresa. Cadastre em Parâmetros > Modelos de documentos (ou peça a liberação a um supervisor).`);
	}
	return lerSemFilial(m.id);
}

// ------------------------------------------------------------------------------------------ desktop

const TIPO_DOC = () => Object.fromEntries(Object.entries(catalogo.TIPOS).map(([k, v]) => [k, v.desktop]));

/** Modelos HTML do desktop (config_impressao FORMATO 'H') do tipo, com a indicação de já importado. */
async function desktopLista(req, tipo) {
	const docs = tipo ? [TIPO_DOC()[tipo]].filter(Boolean) : Object.values(TIPO_DOC());
	if (!docs.length) return [];
	const linhas = await consultar(`SELECT c.CODIGO codigo, TRIM(c.DESCRICAO) descricao, c.TIPO_DOC tipo_doc, c.FILIAL filial, c.PADRAO padrao, LENGTH(c.CONFIGURACAO) tamanho,
		(SELECT COUNT(*) FROM ${T()} m WHERE m.ORIGEM = 'desktop' AND m.ORIGEM_ID = c.CODIGO) importado
		FROM ${P()}_publico.config_impressao c WHERE c.FORMATO = 'H' AND c.TIPO_DOC IN (:docs) ORDER BY c.TIPO_DOC, c.DESCRICAO`, { docs });
	const tipoDe = Object.fromEntries(Object.entries(TIPO_DOC()).map(([k, v]) => [v, k]));
	const visiveis = [];
	for (const l of linhas) if (await empresaVisivel(req, l.filial)) visiveis.push({ ...l, tipo: tipoDe[l.tipo_doc], tipo_nome: catalogo.TIPOS[tipoDe[l.tipo_doc]].nome, padrao: l.padrao === 'X', importado: n(l.importado) > 0, filial: n(l.filial) });
	return visiveis;
}

/** Converte um modelo HTML do desktop para o editor (não grava). */
async function desktopConverter(req, codigo) {
	const [c] = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TIPO_DOC tipo_doc, FORMATO formato, FILIAL filial, PADRAO padrao, CONFIGURACAO configuracao
		FROM ${P()}_publico.config_impressao WHERE CODIGO = :c`, { c: n(codigo) });
	if (!c || !(await empresaVisivel(req, c.filial))) throw new ErroModelo('nao_encontrado', 'Modelo do MaestriaTech desktop não encontrado.');
	if (c.formato !== 'H') throw new ErroModelo('invalido', 'Só os modelos em HTML do MaestriaTech desktop podem ser importados (os matriciais e em RTF não).', { erros: ['Formato não suportado.'] });
	const tipo = Object.entries(TIPO_DOC()).find(([, v]) => v === c.tipo_doc);
	if (!tipo) throw new ErroModelo('invalido', `Modelos do tipo ${c.tipo_doc} do MaestriaTech desktop ainda não têm modelo no MaestriaTech.`, { erros: ['Tipo não suportado.'] });
	const r = importacao.converter(importacao.textoDoBanco(c.configuracao), { tipoDoc: c.tipo_doc, tipoWeb: tipo[0] });
	return {
		origem: 'desktop', origem_id: n(c.codigo), tipo: tipo[0], tipo_nome: catalogo.TIPOS[tipo[0]].nome, filial: n(c.filial),
		descricao: t(c.descricao).slice(0, TAMANHO.descricao), conteudo: semEmoji(r.conteudo), cabecalho: '', rodape: '',
		pagina: { ...motor.PAGINA_PADRAO, altura_rodape: 0 },
		traduzidos: r.traduzidos, pendentes: r.pendentes, avisos: r.avisos, lista_desktop: r.lista,
	};
}

module.exports = {
	ErroModelo, ler, detalhar, listar, validar, incluir, alterar, excluir, definirPadrao, versoes, lerVersao, restaurar, disponiveis, empresasComModelo, escolher,
	desktopLista, desktopConverter, usuariosLiberados, ehSupervisor, TAMANHO,
};
