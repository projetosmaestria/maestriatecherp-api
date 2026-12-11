const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const corretor = require('../../services/estoque/corretor');
const { ErroEstoque } = require('../../services/estoque/erro');
const filtros = require('./corretor_estoque_filtros');

/*
 * Compras > Estoque > Corretor de estoque (desktop VENDAS/forms_consulta/u_consultaCorretorEstoque.pas e
 * form_cadastro/u_cadastroCorretorEstoque.pas). Cálculo e gravação em services/estoque/corretor.js, pela rotina única
 * de estoque (services/estoque/movimento.js). Um corretor encerrado não se altera nem se exclui (tem movimento gravado).
 *
 *   GET  /corretor_estoque                 listagem (379.01): texto, setor, tipo, situacao, responsavel, data_inicial,
 *                                          data_final, codigos, avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1
 *   GET  /corretor_estoque/filtros         catálogo do filtro avançado (379.01)
 *   GET  /corretor_estoque/opcoes          setores ativos das empresas liberadas, marcas e subgrupos (379.01)
 *   GET  /corretor_estoque/balanco?setor=  último balanço encerrado do setor (para o tipo Balanço)
 *   POST /corretor_estoque/previa          diferenças apuradas, sem gravar (379.01): { tipo, setor, grupo, subgrupo, marca, produtos }
 *   POST /corretor_estoque                 efetua a correção (379.02): o mesmo corpo + { observacao, conferencia }; até
 *                                          corretor.LIMITE_NA_HORA produtos com diferença responde 201 já corrigido, acima
 *                                          responde 202 com o corretor aberto e corrige em segundo plano (aviso no sino)
 *   GET  /corretor_estoque/:codigo         corretor com as diferenças, o movimento gerado e os produtos do filtro (379.01)
 *
 * Regras (decisões de 09/12/2026): setor obrigatório, ativo e de empresa liberada (Liberação de filial); tipo Balanço
 * só para supervisor (como o desktop) e pelo último balanço encerrado do setor, com os filtros dele; um corretor por
 * vez em toda a empresa; balanço aberto que alcança o setor, o grupo ou a marca recusa; a confirmação recusa (409) se o
 * estoque mudou desde a prévia; até corretor.LIMITE produtos com diferença por correção, em segundo plano acima de
 * corretor.LIMITE_NA_HORA (decisão 12, aprovada em 09/12/2026).
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > 379 - Corretor de estoque
const PERMISSAO_CONSULTAR = '379.01';
const PERMISSAO_CORRIGIR = '379.02';
const PERMISSAO_RELATORIO = '379.03';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; 379 - Corretor de estoque';
const NOMES_PERMISSAO = { [PERMISSAO_CONSULTAR]: 'Acessar', [PERMISSAO_CORRIGIR]: 'Efetuar correção', [PERMISSAO_RELATORIO]: 'Relatório' };

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');

class ErroCorretor extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

async function exigir(req, res, codigo, acao) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${codigo} - ${NOMES_PERMISSAO[codigo] || ''}</small>` });
	return false;
}

function responderErro(res, e, contexto) {
	if (e instanceof ErroCorretor) return res.status(e.status).json({ message: e.message, ...e.extra });
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
	console.error(`[corretor_estoque] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/* ------------------------------------------------------------------ setor e opções */

async function setoresPermitidos(req) {
	const cond = await filiais.condicao(req, 's.FILIAL');
	return consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial FROM ${PRI()}.setores s WHERE s.ATIVO = 'S'${cond} ORDER BY s.NOME`);
}

async function setorDaCorrecao(req, codigo) {
	const setor = numero(codigo);
	if (!setor) throw new ErroCorretor(422, 'Escolha o setor a corrigir.', { campos: ['setor'] });
	const [s] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, ATIVO ativo FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor });
	if (!s) throw new ErroCorretor(422, `O setor ${setor} não existe.`, { campos: ['setor'] });
	if (s.ativo !== 'S') throw new ErroCorretor(422, `O setor ${setor} - ${s.nome} está inativo: escolha um setor ativo.`, { campos: ['setor'] });
	if (!(await setoresPermitidos(req)).some((p) => numero(p.codigo) === setor)) {
		throw new ErroCorretor(403, `O setor ${setor} - ${s.nome} é da empresa ${s.filial}, que não está liberada para você em Colaboradores &gt; Liberação de filial.`);
	}
	return { codigo: numero(s.codigo), nome: s.nome, filial: numero(s.filial) };
}

async function indiceSistema() {
	const [p] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	return numero(p && p.INDICE);
}

const ehSupervisor = (req) => !!(req.restrito || helper.ehSupervisor(req.supervisor));

module.exports.opcoes = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar o corretor de estoque')) return;
		const [setores, marcas, subgrupos] = await Promise.all([
			setoresPermitidos(req),
			consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${PUB()}.cad_pmar WHERE CODIGO > 0 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO codigo, COD_GRUPO grupo, TRIM(DESCRICAO) nome FROM ${PUB()}.subgrupos WHERE CODIGO > 0 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`).catch(() => []),
		]);
		res.json({ setores, marcas, subgrupos, supervisor: ehSupervisor(req), limite: corretor.LIMITE, limite_na_hora: corretor.LIMITE_NA_HORA, tipos: corretor.TIPOS });
	} catch (e) {
		responderErro(res, e, 'consultar as opções do corretor');
	}
};

module.exports.balanco = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar o corretor de estoque')) return;
		const setor = await setorDaCorrecao(req, req.query.setor);
		res.json({ balanco: await corretor.ultimoBalanco(setor.codigo) });
	} catch (e) {
		responderErro(res, e, 'consultar o balanço do setor');
	}
};

/* ------------------------------------------------------------------ prévia e correção */

/** Confere o corpo (tipo, setor, filtros, balanço) e devolve os parâmetros da apuração. */
async function parametros(req, b) {
	const tipo = String(b.tipo || '').toUpperCase();
	const problemas = [];
	if (!['E', 'M', 'B'].includes(tipo)) problemas.push('Escolha o tipo de correção.');
	let setor = null;
	try {
		setor = await setorDaCorrecao(req, b.setor);
	} catch (e) {
		if (!(e instanceof ErroCorretor) || e.status === 403) throw e;
		problemas.push(e.message);
	}
	if (problemas.length) throw new ErroCorretor(422, problemas.join(' '), { problemas });
	const p = { tipo, setor, indice: await indiceSistema() };
	if (tipo === 'B') {
		if (!ehSupervisor(req)) throw new ErroCorretor(403, 'A correção pelo balanço é permitida só para supervisor, como no MaestriaTech desktop.');
		const balanco = await corretor.ultimoBalanco(setor.codigo);
		if (!balanco) throw new ErroCorretor(422, `Não há balanço encerrado para o setor ${setor.codigo} - ${setor.nome}.`, { campos: ['setor'] });
		if (!balanco.itens) throw new ErroCorretor(422, `O balanço ${balanco.codigo} do setor não tem itens.`);
		p.balanco = balanco;
		return p;
	}
	p.grupo = numero(b.grupo);
	p.subgrupo = p.grupo ? numero(b.subgrupo) : 0;
	p.marca = numero(b.marca);
	const lista = (Array.isArray(b.produtos) ? b.produtos : String(b.produtos || '').split(','))
		.map((x) => numero(helper.verificarDecodificarPk(String(x).trim()))).filter(Boolean);
	p.produtos = [...new Set(lista)].slice(0, 1000);
	if (p.produtos.length) {
		const existentes = await consultar(`SELECT CODIGO codigo, GRUPO grupo, SUBGRUPO subgrupo, MARCA marca, TRIM(DESCRICAO) descricao FROM ${PUB()}.cad_prod WHERE CODIGO IN (:lista)`, { lista: p.produtos });
		const porCodigo = new Map(existentes.map((x) => [numero(x.codigo), x]));
		for (const c of p.produtos) {
			const x = porCodigo.get(c);
			if (!x) { problemas.push(`O produto ${c} não existe.`); continue; }
			// Como o desktop (btnAddProdutosClick): o produto precisa ser do grupo, subgrupo e marca escolhidos
			if (p.grupo && numero(x.grupo) && numero(x.grupo) !== p.grupo) problemas.push(`O produto ${c} - ${x.descricao} não é do grupo escolhido.`);
			if (p.subgrupo && numero(x.subgrupo) && numero(x.subgrupo) !== p.subgrupo) problemas.push(`O produto ${c} - ${x.descricao} não é do subgrupo escolhido.`);
			if (p.marca && numero(x.marca) && numero(x.marca) !== p.marca) problemas.push(`O produto ${c} - ${x.descricao} não é da marca escolhida.`);
		}
		if (problemas.length) throw new ErroCorretor(422, problemas.join(' '), { problemas, campos: ['produtos'] });
	}
	return p;
}

const linhaPublica = (r) => ({
	produto: r.produto, descricao: r.descricao, referencia: r.referencia, ativo: r.ativo, controla_lote: r.controla_lote, unidade: r.unidade.sigla, fator: r.unidade.fator,
	entradas: r.entradas, saidas: r.saidas, saldo_mvto: r.saldo_mvto, estoque: r.estoque, estoque_balanco: r.estoque_balanco, movimento_apos: r.movimento_apos,
	estoque_correto: r.estoque_correto, novo_saldo: r.novo_saldo, diferenca: r.diferenca, ent_sai: r.ent_sai, muda_saldo: r.muda_saldo, gera_movimento: r.gera_movimento,
});

module.exports.previa = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar o corretor de estoque')) return;
		const p = await parametros(req, req.body || {});
		const avisoBalanco = p.tipo === 'B' ? null : await corretor.balancoAberto({ setor: p.setor.codigo, grupo: p.grupo, marca: p.marca });
		const r = await corretor.apurar({ ...p, setor: p.setor.codigo });
		const linhas = r.linhas.filter((x) => x.com_diferenca);
		res.json({
			tipo: p.tipo, setor: p.setor, balanco: p.balanco || null, filtros: r.filtros, resumo: r.resumo, limite: corretor.LIMITE, limite_na_hora: corretor.LIMITE_NA_HORA,
			conferencia: corretor.conferencia(r.linhas), bloqueio: avisoBalanco,
			data: linhas.slice(0, corretor.LIMITE_NA_HORA).map(linhaPublica),
		});
	} catch (e) {
		responderErro(res, e, 'verificar as diferenças do estoque');
	}
};

const ROTULOS = {
	tipo: 'Tipo de correção', setor: 'Setor', grupo: 'Grupo', subgrupo: 'Subgrupo', marca: 'Marca', produtos: 'Produtos escolhidos', balanco: 'Balanço',
	observacao: 'Observação', produtos_corrigidos: 'Produtos corrigidos', movimentos: 'Movimentos gravados', saldos: 'Saldos corrigidos',
};

/** Auditoria da correção e texto do resultado (na hora ou ao fim do segundo plano). */
async function registrarCorrecao(req, p, observacao, r) {
	const saldos = r.linhas.filter((x) => x.muda_saldo).length;
	await auditoria.registrar(req, {
		tabela: 'corretor_estoque', entidade: 'Corretor de estoque', registroId: r.codigo, acao: 'I', rotulos: ROTULOS,
		descricao: `${corretor.TIPOS[r.tipo]} no setor ${p.setor.codigo} - ${p.setor.nome}: ${r.linhas.length} produto(s) corrigido(s)`,
		depois: {
			tipo: corretor.TIPOS[r.tipo], setor: `${p.setor.codigo} - ${p.setor.nome}`, grupo: p.grupo || p.balanco?.grupo || '', subgrupo: p.subgrupo || p.balanco?.subgrupo || '',
			marca: p.marca || p.balanco?.marca || '', produtos: (p.produtos || []).join(', '), balanco: p.balanco ? p.balanco.codigo : '', observacao,
			produtos_corrigidos: r.linhas.length, movimentos: r.movimentos || 0, saldos,
		},
	});
	return {
		message: r.tipo === 'Z'
			? `Não há diferenças: o corretor ${r.codigo} foi registrado sem correção.`
			: `Correção concluída: corretor ${r.codigo}, ${qtdTexto(r.linhas.length)} produto(s) corrigido(s)${r.movimentos ? `, ${qtdTexto(r.movimentos)} movimento(s) gravado(s)` : ''}${saldos ? `, ${qtdTexto(saldos)} saldo(s) do setor ajustado(s)` : ''}.`,
		avisos: r.linhas.some((x) => x.muda_saldo && x.controla_lote === 'S')
			? ['Produtos que controlam lote/série tiveram o saldo do setor corrigido, mas o saldo dos lotes não muda: confira em Lotes e séries.'] : [],
	};
}

const qtdTexto = (v) => Number(v).toLocaleString('pt-BR');

module.exports.criar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CORRIGIR, 'efetuar a correção do estoque')) return;
		const b = req.body || {};
		const p = await parametros(req, b);
		const observacao = texto(b.observacao).slice(0, 255);
		const prep = await corretor.preparar({ ...p, req, observacao, conferencia: texto(b.conferencia) || null });
		const aberto = await corretor.abrir(prep);
		if (!aberto.concluido && !prep.segundoPlano) {
			const r = { codigo: aberto.codigo, tipo: p.tipo, ...(await corretor.processar(prep, aberto.codigo)) };
			const fim = await registrarCorrecao(req, p, observacao, r);
			res.status(201).json({ codigo: r.codigo, tipo: r.tipo, ...fim });
			return;
		}
		if (aberto.concluido) {
			const fim = await registrarCorrecao(req, p, observacao, aberto);
			res.status(201).json({ codigo: aberto.codigo, tipo: aberto.tipo, ...fim });
			return;
		}

		// Segundo plano (decisão 12): o corretor já está aberto e os outros movimentos de estoque esperam ele terminar
		const { codigo } = aberto;
		const total = prep.comDif.length;
		const titulo = `Corretor de estoque nº ${codigo}: ${qtdTexto(total)} produtos`;
		const link = `purchase/stock_corrector/view/${codigo}`;
		const id = await notificacao.criar(req.userId, {
			tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link, registroTabela: 'corretor_estoque', registroId: codigo,
			mensagem: `${corretor.TIPOS[p.tipo]} no setor ${p.setor.codigo} - ${p.setor.nome}, em processamento. Enquanto isso, os movimentos de estoque esperam a correção terminar.`,
		});
		res.status(202).json({
			codigo, tipo: p.tipo, segundo_plano: true, notificacao: id,
			message: `São ${qtdTexto(total)} produtos com diferença: a correção nº ${codigo} foi para segundo plano. O sino avisa quando terminar.`,
		});
		setImmediate(async () => {
			try {
				const r = { codigo, tipo: p.tipo, ...(await corretor.processar(prep, codigo)) };
				const fim = await registrarCorrecao(req, p, observacao, r);
				await notificacao.concluir(id, { situacao: 'C', titulo: `${titulo}: concluído`, mensagem: [fim.message, ...fim.avisos].join(' ') });
			} catch (erro) {
				console.error('[corretor] segundo plano:', erro);
				const motivo = erro instanceof ErroEstoque || erro instanceof ErroCorretor ? erro.message : 'erro inesperado no servidor';
				await notificacao.concluir(id, {
					situacao: 'E', titulo: `${titulo}: não concluído`,
					mensagem: `A correção parou (${motivo}). Nada foi gravado no estoque: verifique as diferenças de novo e efetue outra correção.`,
				}).catch((e) => console.error('[corretor] notificação:', e.message));
			}
		});
	} catch (e) {
		responderErro(res, e, 'efetuar a correção do estoque');
	}
};

/* ------------------------------------------------------------------ listagem */

async function condicoes(req, q, permitido) {
	const where = ['1 = 1'];
	const repl = {};
	const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`c.OBSERVACAO LIKE :t${i}`, `s.NOME LIKE :t${i}`, `v.APELIDO LIKE :t${i}`, `v.NOME LIKE :t${i}`, `g.NOME LIKE :t${i}`, `mc.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(t)) { repl[`n${i}`] = Number(t); ou.push(`c.CODIGO = :n${i}`, `c.FILTRO_PRODUTO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (numero(q.setor)) { where.push('c.FILTRO_SETOR = :setor'); repl.setor = numero(q.setor); }
	if (filtros.TIPOS[q.tipo]) { where.push('c.TIPO_CORRECAO = :tipo'); repl.tipo = q.tipo; }
	if (filtros.SITUACOES[q.situacao]) { where.push('c.SITUACAO = :situacao'); repl.situacao = q.situacao; }
	if (numero(q.responsavel)) { where.push('c.RESPONSAVEL = :responsavel'); repl.responsavel = numero(q.responsavel); }
	if (q.com_diferenca === 'S') where.push('IFNULL(dif.produtos, 0) > 0');
	if (q.com_diferenca === 'N') where.push('IFNULL(dif.produtos, 0) = 0');
	if (dataIso(q.data_inicial)) { where.push('c.DATA_ABERT >= :data_inicial'); repl.data_inicial = q.data_inicial; }
	if (dataIso(q.data_final)) { where.push('c.DATA_ABERT <= :data_final'); repl.data_final = q.data_final; }
	if (q.codigos) {
		const codigos = String(q.codigos).split(',').map(numero).filter(Boolean).slice(0, 1000);
		if (codigos.length) { where.push('c.CODIGO IN (:codigos)'); repl.codigos = codigos; }
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	// Visibilidade: setores das empresas liberadas (corretor sem setor só para quem vê todas as empresas)
	return { where: where.join(' AND ') + await filiais.condicao(req, 's.FILIAL'), repl };
}

const ORDENACOES = {
	codigo: 'c.CODIGO {d}', data: 'c.DATA_ABERT {d}, c.HORA_ABERT {d}, c.CODIGO {d}', tipo: 'c.TIPO_CORRECAO {d}, c.CODIGO DESC', setor: `${filtros.SQL.SETOR} {d}, c.CODIGO DESC`,
	produtos: `${filtros.SQL.PRODUTOS} {d}, c.CODIGO DESC`, entradas: `${filtros.SQL.ENTRADAS} {d}, c.CODIGO DESC`, saidas: `${filtros.SQL.SAIDAS} {d}, c.CODIGO DESC`,
	responsavel: `${filtros.SQL.RESPONSAVEL} {d}, c.CODIGO DESC`, situacao: 'c.SITUACAO {d}, c.CODIGO DESC', data_encerramento: 'c.DATA_ENCER {d}, c.HORA_ENCER {d}, c.CODIGO DESC',
	empresa: 's.FILIAL {d}, c.CODIGO DESC',
};

function ordemDaListagem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return ORDENACOES[pedida.campo].replace(/\{d\}/g, direcao);
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, c.CODIGO DESC`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'c.CODIGO DESC';
}

const COLUNAS_BASE = () => `c.CODIGO codigo, ${filtros.SQL.DATA} data, TIME_FORMAT(c.HORA_ABERT, '%H:%i') hora, ${filtros.SQL.DATA_ENCER} data_encerramento,
	TIME_FORMAT(c.HORA_ENCER, '%H:%i') hora_encerramento, c.SITUACAO situacao, c.TIPO_CORRECAO tipo, c.FILTRO_SETOR setor, ${filtros.SQL.SETOR} setor_nome, s.FILIAL filial,
	c.FILTRO_GRUPO grupo, c.FILTRO_SUBGRUPO subgrupo, c.FILTRO_MARCA marca, c.FILTRO_PRODUTO produto, c.FILTRO_BALANCO balanco, c.LIG_BALANCO balanco_ligado,
	${filtros.SQL.GRUPO} grupo_texto, ${filtros.SQL.SUBGRUPO} subgrupo_texto, ${filtros.SQL.MARCA} marca_texto, ${filtros.SQL.PRODUTO} produto_texto,
	c.RESPONSAVEL responsavel, ${filtros.SQL.RESPONSAVEL} responsavel_nome, TRIM(c.OBSERVACAO) observacao,
	${filtros.SQL.PRODUTOS} produtos, ${filtros.SQL.ENTRADAS} entradas, ${filtros.SQL.SAIDAS} saidas, ${filtros.SQL.PRODUTOS_FILTRO()} produtos_filtro`;

function formatarLinha(l) {
	const partes = [l.grupo_texto && `Grupo ${l.grupo_texto}`, l.subgrupo_texto && `Subgrupo ${l.subgrupo_texto}`, l.marca_texto && `Marca ${l.marca_texto}`,
		numero(l.produtos_filtro) > 1 ? `${numero(l.produtos_filtro)} produtos escolhidos` : l.produto_texto && `Produto ${l.produto_texto}`,
		numero(l.balanco) && `Balanço ${l.balanco}`].filter(Boolean);
	return {
		...l, codigo: numero(l.codigo), produtos: numero(l.produtos), entradas: numero(l.entradas), saidas: numero(l.saidas), produtos_filtro: numero(l.produtos_filtro),
		balanco: numero(l.balanco) || null, balanco_ligado: numero(l.balanco_ligado) || null, tipo_texto: filtros.TIPOS[l.tipo] || l.tipo,
		situacao_texto: filtros.SITUACOES[l.situacao] || l.situacao, filtros_texto: partes.length ? partes.join(' · ') : 'Todo o setor',
	};
}

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar o corretor de estoque')) return;
		const q = req.query;
		const permitido = await filtros.permitido(req);
		const cond = await condicoes(req, q, permitido);
		const [contagem] = await consultar(`SELECT COUNT(*) total ${filtros.FROM()} WHERE ${cond.where}`, cond.repl);
		const total = numero(contagem.total);
		if (q.somente_total === '1') return res.json({ total });
		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${COLUNAS_BASE()}${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${filtros.FROM()} WHERE ${cond.where} ORDER BY ${ordemDaListagem(q, extras)} ${pagina}`, cond.repl);
		res.json({ total, data: linhas.map(formatarLinha) });
	} catch (e) {
		responderErro(res, e, 'consultar o corretor de estoque');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/* ------------------------------------------------------------------ um corretor */

module.exports.detalhe = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar o corretor de estoque')) return;
		const codigo = numero(helper.verificarDecodificarPk(req.params.codigo));
		const cond = await filiais.condicao(req, 's.FILIAL');
		const [l] = await consultar(`SELECT ${COLUNAS_BASE()} ${filtros.FROM()} WHERE c.CODIGO = :codigo${cond}`, { codigo });
		if (!l) return res.status(404).json({ message: `Corretor ${codigo} não encontrado ou de um setor de empresa não liberada para você.` });
		const r = formatarLinha(l);
		// Como o desktop: as quantidades gravadas ficam na unidade base e voltam pelo fator da unidade do setor
		const fator = `IFNULL(NULLIF(COALESCE(u.FATOR_QTDE, ps.FATOR_QTDE), 0), 1)`;
		const [diferencas, movimentos, produtos, legado, totais] = await Promise.all([
			consultar(`SELECT d.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', d.PRODUTO)) descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia,
					d.SETOR setor, d.ENTSAI ent_sai, TRIM(u.SIGLA) unidade, d.ENTRADA / ${fator} entradas, d.SAIDA / ${fator} saidas, d.SALDO_MVTO / ${fator} saldo_mvto,
					d.ESTOQUE estoque, d.DIFERENCA / ${fator} diferenca, d.ESTOQUE_CORRETO / ${fator} estoque_correto,
					IF(ib.PRODUTO IS NULL, NULL, d.ESTOQUE_BALANCO / ${fator}) estoque_balanco
				FROM ${PRI()}.corretor_diferenca d
				-- Produto fora da contagem do balanço: sem "contado" (a gravação guarda 0)
				LEFT JOIN ${PRI()}.itens_balanco ib ON ib.BALANCO = :balanco AND ib.PRODUTO = d.PRODUTO AND ib.SETOR = d.SETOR
				LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = d.PRODUTO
				LEFT JOIN ${PRI()}.prod_setor ps ON ps.SETOR = d.SETOR AND ps.PRODUTO = d.PRODUTO AND ps.LIG_COD_REFERENCIA = 0
				LEFT JOIN ${PUB()}.unid_prod u ON u.CODIGO = ps.ID_UNID_PROD
				WHERE d.LIG_ID_CORRETOR = :codigo AND d.ENTSAI IN ('E', 'S') ORDER BY 2, d.PRODUTO LIMIT 5000`, { codigo, balanco: numero(r.balanco) }),
			consultar(`SELECT m.ITEM item, m.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao, m.ENT_SAI ent_sai,
					m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1) quantidade, TRIM(m.UNIDADE) unidade, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, m.SETOR setor
				FROM ${PRI()}.mvto_produtos m LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
				WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'C' AND m.ENT_SAI IN ('E', 'S') ORDER BY m.ITEM LIMIT 5000`, { codigo }),
			consultar(`SELECT cp.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', cp.PRODUTO)) descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia
				FROM ${PRI()}.corretor_produtos cp LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = cp.PRODUTO WHERE cp.LIG_ID_CORRETOR = :codigo ORDER BY 2`, { codigo }),
			consultar(`SELECT COUNT(*) n FROM ${PRI()}.corretor_diferenca WHERE LIG_ID_CORRETOR = :codigo AND ENTSAI NOT IN ('E', 'S')`, { codigo }),
			// Totais: as listas acima mostram até 5.000 (correções grandes vão até corretor.LIMITE)
			consultar(`SELECT (SELECT COUNT(*) FROM ${PRI()}.corretor_diferenca WHERE LIG_ID_CORRETOR = :codigo AND ENTSAI IN ('E', 'S')) diferencas,
					(SELECT COUNT(*) FROM ${PRI()}.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = 'C' AND ENT_SAI IN ('E', 'S')) movimentos`, { codigo }),
		]);
		const arred = (x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && !['referencia', 'descricao', 'unidade'].includes(k) ? n7(v) : (typeof v === 'number' ? n7(v) : v)]));
		res.json({
			...r,
			diferencas: diferencas.map(arred),
			movimentos: movimentos.map(arred),
			produtos_filtro: produtos,
			sem_diferenca_registrados: numero(legado[0] && legado[0].n),
			total_diferencas: numero(totais[0] && totais[0].diferencas),
			total_movimentos: numero(totais[0] && totais[0].movimentos),
		});
	} catch (e) {
		responderErro(res, e, 'consultar o corretor de estoque');
	}
};

module.exports.PERMISSOES = { PERMISSAO_CONSULTAR, PERMISSAO_CORRIGIR, PERMISSAO_RELATORIO };
