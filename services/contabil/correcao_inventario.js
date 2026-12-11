const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const movimento = require('../estoque/movimento');
const inventarios = require('./inventario');
const filtros = require('../../controllers/contabil/correcao_inventario_filtros');

/*
 * Contábil e Escrita > Inventário > Correção inventário SPED (SAX desktop: CONTABIL/forms_consulta/
 * u_consultaCorrecaoInventarioSped.pas, forms_cadastro/u_cadastroCorrecaoInventarioSped.pas e
 * data_module/u_dm_correcaoInventario.pas, com as correções dos commits 9245b4573, 40a366ca4 e e1afb254c do
 * desktop): regras, sem HTTP.
 *
 * Os lançamentos são as linhas TIPO 'I' de mvto_produtos (CHAVE_MVTO = número do inventário, ITEM sequencial por
 * inventário): as diferenças do bloco K280 gravadas em Inventários e as correções lançadas à mão aqui ou no desktop.
 * Servem só ao SPED: não mexem no saldo dos setores. Gravação e exclusão só pela rotina única de estoque
 * (services/estoque/movimento.js: gravarCorrecaoInventario e apagarCorrecoesInventario).
 *
 * Regras (as do desktop corrigido):
 *   - o inventário precisa existir, ser de empresa liberada ao usuário e estar encerrado; o número não pode ser
 *     também de um inventário de outra empresa (inventários antigos repetem o código: o lançamento ficaria ambíguo);
 *   - o produto precisa ser item do inventário e ter a unidade padrão de entrada (a de menor item, como o K280); na
 *     alteração do mesmo produto fica a unidade do próprio lançamento;
 *   - quantidade maior que zero, entrada ou saída, e data da correção até a data final do inventário;
 *   - o item é o próximo do inventário na inclusão e ao trocar o lançamento de inventário (antes ficava sempre 1);
 *   - lançamento usado no bloco K (STATUS 'K') não é alterado nem excluído (409);
 *   - exclusão tudo ou nada.
 * O lançamento cujo inventário não existe mais só aparece para supervisor (como no desktop, onde a consulta só mostra
 * as empresas liberadas).
 */

const { ENT_SAI, STATUS, SITUACOES_INVENTARIO, SQL, dataSql } = filtros;
const { ErroInventario, lerNumero, lerData, dataBr } = inventarios;
const MAX_EXCLUSAO = 200;

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const texto = (v) => String(v ?? '').trim();
const n = (v) => Number(v) || 0;
const quantidadeBr = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 7 });

const SELECT_BASE = () => `m.CODIGO codigo, m.CHAVE_MVTO inventario, m.ITEM item, m.ENT_SAI ent_sai, m.PRODUTO produto,
	TRIM(p.DESCRICAO) descricao, TRIM(p.REFERENCIA) referencia, IF(p.CODIGO IS NULL, 'N', 'S') produto_existe,
	m.QUANTIDADE quantidade, TRIM(m.UNIDADE) unidade, m.ITEM_UNID item_unid, m.FATOR_VAL fator_val, m.FATOR_QTDE fator_qtde,
	${dataSql('m.DATA_MVTO')} data_mvto, ${SQL.STATUS} status,
	i.ID inventario_id, i.FILIAL filial, ${SQL.EMPRESA} empresa, i.SITUACAO situacao_inventario,
	${dataSql('i.DATA_INICIAL')} data_inicial, ${dataSql('i.DATA_FINAL')} data_final`;
// Inventário pelo número (o de menor ID quando o código se repete em empresas diferentes)
const FROM = () => `mvto_produtos m
	LEFT JOIN inventarios i ON i.ID = (SELECT MIN(i2.ID) FROM inventarios i2 WHERE i2.CODIGO = m.CHAVE_MVTO)
	LEFT JOIN empresas e ON e.FILIAL = i.FILIAL
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_prod p ON p.CODIGO = m.PRODUTO`;

const ORDENACOES = {
	codigo: ['m.CODIGO'],
	descricao: ['p.DESCRICAO', 'm.PRODUTO'],
	produto: ['m.PRODUTO'],
	inventario: ['m.CHAVE_MVTO', 'm.ITEM'],
	empresa: ['i.FILIAL'],
	data_mvto: ['m.DATA_MVTO'],
	ent_sai: ['m.ENT_SAI'],
	quantidade: ['m.QUANTIDADE'],
	unidade: ['m.UNIDADE'],
	fator_val: ['m.FATOR_VAL'],
	fator_qtde: ['m.FATOR_QTDE'],
	item: ['m.ITEM'],
	data_inicial: ['i.DATA_INICIAL'],
	data_final: ['i.DATA_FINAL'],
	status: ['m.STATUS'],
};

function formatar(l) {
	const entSai = l.ent_sai === 'S' ? 'S' : 'E';
	const status = l.status === 'K' ? 'K' : 'A';
	const encontrado = Number(l.inventario_id) > 0;
	const empresa = l.empresa ? String(l.empresa).trim() : '';
	return {
		codigo: Number(l.codigo) || 0,
		inventario: Number(l.inventario) || 0,
		inventario_id: encontrado ? Number(l.inventario_id) : null,
		inventario_encontrado: encontrado,
		item: Number(l.item) || 0,
		filial: encontrado ? Number(l.filial) || 0 : null,
		empresa,
		empresa_texto: encontrado ? `${Number(l.filial) || 0}${empresa ? ` - ${empresa}` : ''}` : 'Inventário não encontrado',
		situacao_inventario: encontrado ? l.situacao_inventario : null,
		situacao_inventario_nome: encontrado ? (SITUACOES_INVENTARIO[l.situacao_inventario] || '') : 'Não encontrado',
		data_inicial: encontrado ? l.data_inicial || null : null,
		data_final: encontrado ? l.data_final || null : null,
		produto: Number(l.produto) || 0,
		descricao: l.descricao || (l.produto_existe === 'S' ? '' : '(produto excluído do cadastro)'),
		referencia: l.referencia || '',
		ent_sai: entSai,
		ent_sai_nome: ENT_SAI[entSai],
		quantidade: n(l.quantidade),
		unidade: l.unidade || '',
		item_unid: Number(l.item_unid) || 0,
		fator_val: n(l.fator_val),
		fator_qtde: n(l.fator_qtde),
		data_mvto: l.data_mvto || null,
		status,
		status_nome: STATUS[status],
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'm.CODIGO DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return `m.DATA_MVTO DESC, m.CHAVE_MVTO DESC, m.ITEM DESC, ${desempate}`;
}

/**
 * Busca rápida: número (código do produto, número do inventário ou do lançamento), data dd/mm/aaaa da correção ou
 * palavras na descrição ou na referência do produto.
 */
function condicaoTexto(valor) {
	const t = texto(valor);
	if (!t) return null;
	const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	if (m) {
		const data = lerData(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
		if (data) return { sql: 'm.DATA_MVTO = :busca_data', repl: { busca_data: data } };
	}
	if (/^\d{1,10}$/.test(t)) {
		return { sql: '(m.PRODUTO = :busca_num OR m.CHAVE_MVTO = :busca_num OR m.CODIGO = :busca_num)', repl: { busca_num: Number(t) } };
	}
	const repl = {};
	const partes = t.split(/\s+/).filter(Boolean).slice(0, 8).map((p, i) => {
		repl[`busca_${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		return `(p.DESCRICAO LIKE :busca_${i} OR p.REFERENCIA LIKE :busca_${i} OR p.NUM_FABRICANTE LIKE :busca_${i})`;
	});
	return { sql: partes.join(' AND '), repl };
}

/** Condição (WHERE) e valores da listagem; usada também pela exportação. */
async function condicaoListagem(req, q, { permitido }) {
	const where = ["m.TIPO = 'I'"];
	let repl = {};
	const filial = inteiro(q.filial);
	if (filial >= 0) {
		where.push('i.FILIAL = :filial');
		repl.filial = filial;
	}
	const inventario = inteiro(q.inventario);
	if (inventario > 0) {
		where.push('m.CHAVE_MVTO = :inventario');
		repl.inventario = inventario;
	}
	const entSai = String(q.ent_sai || '').trim().toUpperCase();
	if (ENT_SAI[entSai]) {
		where.push('m.ENT_SAI = :ent_sai');
		repl.ent_sai = entSai;
	}
	const dataInicial = lerData(q.data_inicial);
	const dataFinal = lerData(q.data_final);
	if (dataInicial) {
		where.push('m.DATA_MVTO >= :data_inicial');
		repl.data_inicial = dataInicial;
	}
	if (dataFinal) {
		where.push('m.DATA_MVTO <= :data_final');
		repl.data_final = dataFinal;
	}
	const codigos = String(q.ids || '').split(',').map(inteiro).filter((c) => c > 0).slice(0, 1000);
	if (codigos.length) {
		where.push('m.CODIGO IN (:codigos)');
		repl.codigos = codigos;
	}
	const busca = condicaoTexto(q.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroInventario('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	// Empresas liberadas (o lançamento sem inventário fica só para supervisor e acesso restrito)
	return { condicao: where.join(' AND ') + (await filiais.condicao(req, 'i.FILIAL')), repl };
}

/** Listagem: busca, empresa, inventário, entrada/saída, período da data, filtro avançado, colunas, ordem e página. */
async function listar(req, q, { permitido }) {
	const { condicao, repl } = await condicaoListagem(req, q, { permitido });
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM()} WHERE ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

/** Lançamento visível ao usuário; null se não existir ou se o inventário for de empresa não liberada. */
async function lerSimples(req, codigo, transaction) {
	const cond = await filiais.condicao(req, 'i.FILIAL');
	const [linha] = await consultar(`SELECT ${SELECT_BASE()}, ${SQL.QTDE_INVENTARIO} qtde_inventario
		FROM ${FROM()} WHERE m.CODIGO = :codigo AND m.TIPO = 'I' ${cond}`, { codigo }, transaction);
	return linha ? { ...formatar(linha), qtde_inventario: linha.qtde_inventario === null ? null : n(linha.qtde_inventario) } : null;
}

async function lerOuFalhar(req, codigoPedido, transaction) {
	const codigo = inteiro(codigoPedido);
	const registro = codigo > 0 ? await lerSimples(req, codigo, transaction) : null;
	if (!registro) throw new ErroInventario('nao_encontrado', `Lançamento não encontrado${codigo > 0 ? ` (número ${codigo})` : ''}: pode ter sido excluído por outro usuário.`);
	return registro;
}

/** GET /contabil_correcao_inventario/:id — o lançamento com o inventário e a quantidade do produto no inventário. */
async function ler(req, id) {
	const r = await lerOuFalhar(req, id);
	return { ...r, bloqueio: r.status === 'K' ? 'Este lançamento já foi usado no bloco K do SPED e não pode ser alterado nem excluído.' : null };
}

/** Casas decimais da empresa (DECIMAL_PROD_QTDE, de 0 a 7); em branco, 2. */
const casas = (v) => (v === null || v === undefined || v === '' ? 2 : Math.max(0, Math.min(7, Number(v) || 0)));

/**
 * GET /contabil_correcao_inventario/opcoes — empresas liberadas (com as casas da quantidade), o último inventário
 * encerrado delas (o que o cadastro abre, como o desktop) e a data de hoje.
 */
async function opcoes(req) {
	const condEmpresa = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await consultar(`SELECT e.FILIAL filial, ${SQL.EMPRESA} nome, e.DECIMAL_PROD_QTDE qtde
		FROM empresas e WHERE e.FILIAL > 0 ${condEmpresa} ORDER BY e.FILIAL`, {});
	const condInv = await filiais.condicao(req, 'i.FILIAL');
	const [ultimo] = await consultar(`SELECT i.ID id FROM inventarios i WHERE i.SITUACAO = 'E' AND i.CODIGO > 0 ${condInv}
		ORDER BY i.DATA_FINAL DESC, i.ID DESC LIMIT 1`, {});
	return {
		empresas: empresas.map((e) => {
			const nome = e.nome ? String(e.nome).trim() : '';
			return { filial: Number(e.filial), nome, valor: Number(e.filial), texto: `${e.filial}${nome ? ` - ${nome}` : ''}` };
		}),
		decimais: Object.fromEntries(empresas.map((e) => [Number(e.filial), casas(e.qtde)])),
		ultimo_inventario: ultimo ? await inventarioParaTela(req, ultimo.id) : null,
		ent_sai: Object.entries(ENT_SAI).map(([valor, t]) => ({ valor, texto: t })),
		hoje: hoje(),
	};
}

/** Inventário como o cadastro mostra (número, empresa, período e situação); null se não existir ou não for liberado. */
async function inventarioParaTela(req, id, transaction) {
	const inv = await inventarios.lerSimples(req, id, transaction);
	if (!inv) return null;
	return {
		id: inv.id, codigo: inv.codigo, filial: inv.filial, empresa: inv.empresa, data_inicial: inv.data_inicial,
		data_final: inv.data_final, situacao: inv.situacao, situacao_nome: inv.situacao_nome,
	};
}

/** Unidade padrão de entrada do produto (a de menor item); null se não tiver. */
async function unidadeEntrada(produto, transaction) {
	const pub = bancoEmpresa.banco('publico');
	const [u] = await consultar(`SELECT u.ITEM item, TRIM(u.SIGLA) sigla, u.FATOR_VAL fator_val, u.FATOR_QTDE fator_qtde
		FROM ${pub}.unid_prod u WHERE u.PRODUTO = :produto AND u.PADR_ENT = 'S' ORDER BY u.ITEM LIMIT 1`, { produto }, transaction);
	return u ? { item: Number(u.item) || 0, sigla: u.sigla || '', fator_val: n(u.fator_val), fator_qtde: n(u.fator_qtde) } : null;
}

/** Produto como item do inventário: descrição, quantidade no inventário e a unidade padrão de entrada. */
async function itemDoInventario(inv, produto, transaction) {
	const pub = bancoEmpresa.banco('publico');
	const [p] = await consultar(`SELECT it.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.REFERENCIA) referencia, it.QUANTIDADE quantidade
		FROM itens_inventario it LEFT JOIN ${pub}.cad_prod p ON p.CODIGO = it.PRODUTO
		WHERE it.FILIAL = :filial AND it.INVENTARIO = :numero AND it.PRODUTO = :produto LIMIT 1`,
	{ filial: inv.filial, numero: inv.codigo, produto }, transaction);
	if (!p) return null;
	return {
		produto: Number(p.produto), descricao: p.descricao || '', referencia: p.referencia || '', qtde_inventario: n(p.quantidade),
		unidade: await unidadeEntrada(produto, transaction),
	};
}

/**
 * GET /contabil_correcao_inventario/produto?inventario=&produto= — o produto como item do inventário (o que o
 * cadastro mostra ao digitar o código). 404 se o inventário não for visível; 422 se o produto não for item dele.
 */
async function produtoDoInventario(req, q) {
	const inv = await inventarioParaTela(req, inteiro(q.inventario));
	if (!inv) throw new ErroInventario('nao_encontrado', 'Inventário não encontrado.');
	const produto = inteiro(q.produto);
	if (!(produto > 0)) throw new ErroInventario('invalido', 'Informe o produto.');
	const item = await itemDoInventario(inv, produto);
	if (!item) throw new ErroInventario('invalido', `O produto ${produto} não é item do inventário ${inv.codigo}.`, { erros: [`O produto ${produto} não é item do inventário ${inv.codigo}.`] });
	return { inventario: inv, ...item };
}

/**
 * Lê e valida o corpo da gravação; devolve os dados ou lança ErroInventario com a lista completa dos problemas.
 * antes: o lançamento na alteração (fica a unidade dele quando o produto é o mesmo).
 */
async function validar(req, corpo, antes, transaction) {
	const c = corpo || {};
	const problemas = [];
	let inv = null;
	const inventarioId = inteiro(c.inventario_id);
	if (!(inventarioId > 0)) problemas.push('Escolha o inventário.');
	else {
		inv = await inventarioParaTela(req, inventarioId, transaction);
		if (!inv) problemas.push('Inventário não encontrado (ou de empresa não liberada para você em Colaboradores > Liberação de filial).');
		else if (inv.situacao !== 'E') problemas.push(`O inventário ${inv.codigo} não está encerrado: a correção do inventário SPED só vale para inventário encerrado.`);
	}
	const produto = inteiro(c.produto);
	let item = null;
	if (!(produto > 0)) problemas.push('Informe o produto.');
	else if (inv) {
		item = await itemDoInventario(inv, produto, transaction);
		if (!item) problemas.push(`O produto ${produto} não é item do inventário ${inv.codigo}.`);
	}
	const quantidade = lerNumero(c.quantidade);
	if (!(quantidade > 0)) problemas.push('A quantidade para correção deve ser maior que zero.');
	const entSai = String(c.ent_sai || '').trim().toUpperCase();
	if (!ENT_SAI[entSai]) problemas.push('Informe se a correção é de entrada ou de saída.');
	const data = lerData(c.data_mvto);
	if (!data) problemas.push('Informe uma data da correção válida.');
	else if (inv && inv.data_final && data > inv.data_final) {
		problemas.push(`A data da correção não pode ser posterior à data final do inventário (${dataBr(inv.data_final)}).`);
	}
	// Unidade: a do próprio lançamento quando o produto não muda; senão a padrão de entrada do produto
	let unidade = null;
	if (antes && antes.produto === produto && antes.item_unid > 0) {
		unidade = { item: antes.item_unid, sigla: antes.unidade, fator_val: antes.fator_val, fator_qtde: antes.fator_qtde };
	} else if (item) {
		unidade = item.unidade;
		if (!unidade) problemas.push(`O produto ${produto} não tem unidade padrão de entrada no cadastro.`);
	}
	if (problemas.length) throw new ErroInventario('invalido', problemas.join(' '), { erros: problemas });
	const compartilhado = await inventarios.numeroCompartilhado(inv, transaction);
	if (compartilhado) {
		throw new ErroInventario('em_uso', `O número ${inv.codigo} também é de um inventário da empresa ${compartilhado.filial} (inventários antigos repetem o código em cada empresa): o lançamento ficaria sem empresa definida. Lance a correção pelo MaestriaTech desktop ou fale com o suporte.`);
	}
	return { inv, item, produto, quantidade, entSai, data, unidade };
}

/**
 * POST /contabil_correcao_inventario e PUT /:id — inclui ou altera o lançamento, numa transação (o inventário fica
 * travado para não ser reaberto nem excluído no meio). Devolve { antes, depois } para o log.
 */
async function gravar(req, corpo, idPedido) {
	const antes = idPedido === undefined ? null : await lerOuFalhar(req, idPedido);
	if (antes && antes.status === 'K') throw new ErroInventario('bloqueado', 'Este lançamento já foi usado no bloco K do SPED e não pode ser alterado.');
	const codigo = await principal.transaction(async (transaction) => {
		const d = await validar(req, corpo, antes, transaction);
		const [agora] = await consultar('SELECT SITUACAO situacao FROM inventarios WHERE ID = :id FOR UPDATE', { id: d.inv.id }, transaction);
		if (!agora) throw new ErroInventario('nao_encontrado', `O inventário ${d.inv.codigo} foi excluído agora há pouco.`);
		if (agora.situacao !== 'E') throw new ErroInventario('invalido', `O inventário ${d.inv.codigo} foi reaberto agora há pouco: a correção só vale para inventário encerrado.`);
		const r = await movimento.gravarCorrecaoInventario({
			codigo: antes ? antes.codigo : undefined,
			inventario: d.inv.codigo, produto: d.produto, entSai: d.entSai, quantidade: d.quantidade, data: d.data,
			unidade: d.unidade.sigla, itemUnid: d.unidade.item, fatorVal: d.unidade.fator_val, fatorQtde: d.unidade.fator_qtde,
		}, { transaction, req });
		return r.codigo;
	});
	const depois = await lerOuFalhar(req, codigo);
	return { antes, depois };
}

/**
 * DELETE /contabil_correcao_inventario/:ids — exclui os lançamentos, tudo ou nada: se algum não existir (ou for de
 * empresa não liberada) ou já tiver sido usado no bloco K, nenhum é excluído.
 */
async function excluir(req, idsPedidos) {
	const codigos = [...new Set(String(idsPedidos || '').split(',').map(inteiro).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroInventario('invalido', 'Informe os lançamentos a excluir.');
	if (codigos.length > MAX_EXCLUSAO) throw new ErroInventario('invalido', `Exclua até ${MAX_EXCLUSAO} lançamentos por vez.`);

	const registros = [];
	for (const codigo of codigos) {
		const r = await lerSimples(req, codigo);
		if (r) registros.push(r);
	}
	const encontrados = new Set(registros.map((r) => r.codigo));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroInventario('nao_encontrado', `Lançamento(s) não encontrado(s) (número ${faltando.join(', ')}). Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.status === 'K')
		.map((r) => ({ id: r.codigo, codigo: r.codigo, nome: descrever(r), usos: ['usado no bloco K do SPED'] }));
	if (bloqueados.length) {
		throw new ErroInventario('em_uso', `${bloqueados.length === 1 ? 'Um lançamento já foi usado' : `${bloqueados.length} lançamentos já foram usados`} no bloco K do SPED. Nada foi excluído.`, { bloqueados });
	}
	await principal.transaction(async (transaction) => {
		await movimento.apagarCorrecoesInventario({ codigos: registros.map((r) => r.codigo) }, { transaction, req });
	});
	return registros;
}

/** Texto do lançamento (sem o número, para o resumo do log, que já leva o número). */
const descrever = (r, { semNumero = false } = {}) => `${semNumero ? '' : `Lançamento ${r.codigo} - `}inventário ${r.inventario} - produto ${r.produto}${r.descricao ? ` - ${r.descricao}` : ''}`;

/** Lançamento para o log: nomes dos campos como a tela mostra. */
function paraLog(r) {
	return {
		inventario: `${r.inventario}${r.filial ? ` (empresa ${r.filial})` : ''}`,
		produto: `${r.produto}${r.descricao ? ` - ${r.descricao}` : ''}`,
		ent_sai: r.ent_sai_nome,
		quantidade: quantidadeBr(r.quantidade),
		unidade: r.unidade,
		data_mvto: dataBr(r.data_mvto),
		item: r.item,
	};
}

module.exports = {
	condicaoTexto, condicaoListagem, ordenacao, listar, lerSimples, lerOuFalhar, ler, opcoes, inventarioParaTela, unidadeEntrada,
	itemDoInventario, produtoDoInventario, validar, gravar, excluir, descrever, paraLog, formatar, MAX_EXCLUSAO,
};
