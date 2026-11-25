const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/repasse_personalizado_filtros');

/*
 * Imobiliária > Relatórios gerenciais > Repasse personalizado (SAX desktop: IMOBILIARIA/forms_consulta/
 * u_consultaRepassePersonalizado.pas, a apuração de forms_relatorio/u_relRepassePersonalizado.pas e o relatório
 * RELATORIO/arquivos_de_relatorio/relatorioRepassePersonalizado.fr3): regras, sem HTTP.
 *
 * Um relatório (principal.ordem_repasse_personalizado) guarda os filtros da apuração — empresa (0 = todas), proprietário
 * (0 = todos), locatário (0 = todos) e a ordem de repasse ou o período de pagamento — e os itens apurados
 * (principal.repasse_personalizado, um por imóvel + locação de cada título de repasse pago), que o relatório imprime.
 *
 * Apuração (NovoApuracaoRepasse do desktop, com as correções do develop de 25/11/2026, commit 401942ccb):
 *   1) títulos de repasse: ct_pagar ligado a uma ordem de repasse (contrato_adm_ct_pagar.LIG_ID_ORDEM_ADM > 0), da
 *      empresa, do proprietário (fornecedor do título) e da ordem ou pagos no período, um por empresa + ordem + proprietário;
 *   2) para cada um, os pares imóvel + locação do movimento da ordem e do proprietário (mvto_contrato_adm);
 *   3) para cada par, o movimento do par (e do locatário da locação, se filtrado) somado por tipo de lançamento:
 *        RA/RF/RFF/RE/REE/RR/RRR: desconto += VALOR_DESCONTO; RF/RFF/RRR: aluguel += VALOR; RE/REE: outros ± VALOR (C/D);
 *        RA/RR: aluguel += VALOR_ALUGUEL; TA: taxa += VALOR; IR: ir += VALOR; EX: outros ± VALOR (C/D);
 *      a referência (MM/AAAA) é a do último lançamento de repasse (DataReferencia) e a lista de imóveis é a da locação;
 *   4) um item por par com soma diferente de zero, com VALOR_REPASSE = aluguel - desconto.
 * Sem nenhum item nada é gravado. A gravação (itens antigos apagados, relatório gravado e itens novos) é uma transação.
 * Correções que já valiam no desktop corrigido: locação dupla no mesmo imóvel (filtra o par imóvel + locação), títulos sem
 * ordem de repasse ignorados, RRR somado pelo VALOR. Diferença de propósito: referência sem a tabela de origem fica em
 * branco (o desktop gravava "12/1899" ou "00/0000").
 *
 * Empresas liberadas ao usuário (Colaboradores > Liberação de filial): relatório de uma empresa não liberada não aparece
 * (404); o de todas as empresas (FILIAL 0) aparece, mas os totais, o relatório e a apuração só consideram as liberadas.
 */

class ErroRepasse extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'duplicado' | 'bloqueado' | 'sem_resultado' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const consultar = (sql, replacements = {}, opcoes = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
const executar = (sql, replacements = {}, opcoes = {}) => principal.query(sql, { replacements, ...opcoes });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
const dataIso = (v) => {
	const s = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s <= '1900-01-01') return '';
	const [a, m, d] = s.split('-').map(Number);
	const x = new Date(Date.UTC(a, m - 1, d));
	return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? s : '';
};
const br = (d) => (dataIso(d) ? dataIso(d).split('-').reverse().join('/') : '');
const listaIds = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter((x) => x > 0))];
const nomeValido = (v) => (/[\p{L}\p{N}]/u.test(t(v)) ? t(v) : '');
const dataSql = filtros.dataSql;
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Tipos de lançamento do movimento da ordem de repasse (nomes do relatório do desktop)
const TIPOS = { RA: 'Aluguel', RF: 'Faturamento', RFF: 'Faturamento', RR: 'Res Sperata', RRR: 'Res Sperata', RE: 'Repasse Extra', REE: 'Repasse Extra', EX: 'Extra' };
const nomeTipo = (tipo) => TIPOS[t(tipo).toUpperCase()] || 'Outro';
const TIPOS_REPASSE = ['RA', 'RF', 'RFF', 'RE', 'REE', 'RR', 'RRR'];
// Fora destes, o lançamento entra nos "detalhes dos extras" do relatório
const TIPOS_SEM_EXTRAS = "('RF','RA','IR','TA','RR','REE','RE','RFF','RRR')";

/* ---------------------------------------------------------------------------------------------------------------
 * Empresas liberadas. `acesso.filiais`: null (todas) ou a lista de filiais liberadas (filiais.permitidas(req)).
 * ------------------------------------------------------------------------------------------------------------- */

/** Relatórios visíveis: os das empresas liberadas e os de todas as empresas (FILIAL 0). */
function condicaoRelatorio(acesso = {}) {
	const lista = acesso.filiais;
	if (!Array.isArray(lista)) return '';
	return lista.length ? `(R.FILIAL = 0 OR R.FILIAL IN (${lista.map(n).join(',')}))` : 'R.FILIAL = 0';
}

/** Itens considerados (totais, relatório, exportação): só os das empresas liberadas. */
function condicaoItens(acesso = {}, coluna = 'RI.FILIAL') {
	const lista = acesso.filiais;
	if (!Array.isArray(lista)) return '';
	return lista.length ? ` AND ${coluna} IN (${lista.map(n).join(',')})` : ' AND 1 = 0';
}

const liberada = (acesso, filial) => !Array.isArray(acesso.filiais) || acesso.filiais.includes(n(filial));

/* ---------------------------------------------------------------------------------------------------------------
 * Listagem
 * ------------------------------------------------------------------------------------------------------------- */

const CAMPOS = (cf) => `R.ID_ORDEM id, R.FILIAL filial, ${filtros.SQL.empresa()} empresa_nome, R.ID_PROPRIETARIO proprietario,
	TRIM(F.RAZAO_SOCIAL) proprietario_razao, TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) proprietario_documento,
	R.ID_LOCATARIO locatario, TRIM(C.NOME) locatario_razao, TRIM(C.APELIDO) locatario_apelido, TRIM(C.CPF) locatario_documento,
	R.ID_ORDEM_ADM ordem_repasse, TRIM(O.DESCRICAO) ordem_descricao, ${dataSql('R.DATA_PAG_INICIAL')} data_pag_inicial,
	${dataSql('R.DATA_PAG_FINAL')} data_pag_final, ${dataSql('R.DATA_CADASTRO')} data_cadastro, COALESCE(R.EXIBIR_EXTRAS, 'S') exibir_extras,
	R.ID_USUARIO usuario, TRIM(V.NOME) usuario_nome, ${filtros.SQL.qtdItens(cf)} qtd_itens, ${filtros.SQL.repasse(cf)} total_repasse`;

function normalizar(r) {
	const proprietario = n(r.proprietario);
	const locatario = n(r.locatario);
	const filial = n(r.filial);
	const razao = nomeValido(r.proprietario_razao);
	const fantasia = nomeValido(r.proprietario_fantasia);
	const nomeLoc = nomeValido(r.locatario_razao);
	const apelido = nomeValido(r.locatario_apelido);
	return {
		id: n(r.id),
		filial,
		empresa_nome: filial ? t(r.empresa_nome) || `Empresa ${filial}` : 'Todas as empresas',
		proprietario,
		proprietario_nome: proprietario ? razao || fantasia || `Fornecedor ${proprietario}` : 'Todos os proprietários',
		proprietario_fantasia: proprietario ? fantasia : '',
		proprietario_documento: proprietario ? t(r.proprietario_documento) : '',
		locatario,
		locatario_nome: locatario ? nomeLoc || apelido || `Cliente ${locatario}` : 'Todos os locatários',
		locatario_apelido: locatario ? apelido : '',
		locatario_documento: locatario ? t(r.locatario_documento) : '',
		ordem_repasse: n(r.ordem_repasse),
		ordem_descricao: t(r.ordem_descricao),
		data_pag_inicial: r.data_pag_inicial || '',
		data_pag_final: r.data_pag_final || '',
		periodo_texto: n(r.ordem_repasse)
			? `Ordem de repasse ${n(r.ordem_repasse)}${t(r.ordem_descricao) ? ` - ${t(r.ordem_descricao)}` : ''}`
			: `Pagamento de ${br(r.data_pag_inicial) || '?'} a ${br(r.data_pag_final) || '?'}`,
		data_cadastro: r.data_cadastro || '',
		exibir_extras: t(r.exibir_extras).toUpperCase() === 'N' ? 'N' : 'S',
		usuario: n(r.usuario),
		usuario_nome: t(r.usuario_nome),
		qtd_itens: n(r.qtd_itens),
		total_repasse: centavos(r.total_repasse),
		...Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('col_'))),
	};
}

const ORDENACOES = {
	id: 'R.ID_ORDEM',
	filial: 'R.FILIAL',
	proprietario: 'F.RAZAO_SOCIAL',
	locatario: 'C.NOME',
	ordem_repasse: 'R.ID_ORDEM_ADM',
	data_pag_inicial: 'R.DATA_PAG_INICIAL',
	data_pag_final: 'R.DATA_PAG_FINAL',
	data_cadastro: 'R.DATA_CADASTRO',
	qtd_itens: 'qtd_itens',
	total_repasse: 'total_repasse',
};

/** ORDER BY pedida (JSON [{ campo, ordem }]); sem ordem, a do desktop: o relatório mais novo primeiro. */
function ordenacao(ordemPedida, extras = []) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, R.ID_ORDEM DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, R.ID_ORDEM DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'R.ID_ORDEM DESC';
}

/**
 * Condição da listagem (sem o WHERE). q: { texto, filial, proprietario, locatario, cadastro_inicio, cadastro_fim, ids,
 * avancado }. Com `filial`, só os relatórios daquela empresa (os de todas as empresas, FILIAL 0, com filial=0).
 */
function condicao(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const where = ['R.ID_ORDEM > 0'];
	const repl = {};
	const visiveis = condicaoRelatorio(acesso);
	if (visiveis) where.push(visiveis);
	if (q.filial !== undefined && q.filial !== '' && /^\d+$/.test(String(q.filial))) { where.push('R.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (inteiro(q.proprietario)) { where.push('R.ID_PROPRIETARIO = :proprietario'); repl.proprietario = inteiro(q.proprietario); }
	if (inteiro(q.locatario)) { where.push('R.ID_LOCATARIO = :locatario'); repl.locatario = inteiro(q.locatario); }
	if (dataIso(q.cadastro_inicio)) { where.push('R.DATA_CADASTRO >= :cadInicio'); repl.cadInicio = dataIso(q.cadastro_inicio); }
	if (dataIso(q.cadastro_fim)) { where.push('R.DATA_CADASTRO <= :cadFim'); repl.cadFim = dataIso(q.cadastro_fim); }
	if (q.ids !== undefined && q.ids !== '') {
		const ids = listaIds(q.ids);
		where.push(ids.length ? `R.ID_ORDEM IN (${ids.join(',')})` : '1 = 0');
	}

	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		// Como o desktop: razão social do proprietário, nome e apelido do locatário e número do relatório
		const busca = ['F.RAZAO_SOCIAL LIKE :texto', 'F.NOME_FANTASIA LIKE :texto', 'C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', 'V.NOME LIKE :texto', 'O.DESCRICAO LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			busca.unshift('R.ID_ORDEM = :numero', 'R.ID_ORDEM_ADM = :numero');
			repl.numero = Number(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(condicaoItens(acesso)), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroRepasse('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { sql: where.join(' AND '), repl };
}

/** Listagem com contagem, soma do valor do repasse, colunas escolhidas, ordem e página. */
async function listar(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const cf = condicaoItens(acesso);
	const c = condicao(q, { permitido, acesso });
	const [tot] = await consultar(`SELECT COUNT(*) total, SUM(${filtros.SQL.repasse(cf)}) repasse FROM ${filtros.FROM()} WHERE ${c.sql}`, c.repl);
	const resposta = { total: n(tot.total), totais: { repasse: centavos(tot.repasse) } };
	if (q.somente_total === '1' || q.somente_total === 1) return resposta;

	const catalogo = filtros.colunas(cf);
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((k) => catalogo[k].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS(cf)} ${colunasGrid.selectExtra(catalogo, extras)} FROM ${filtros.FROM()}
		WHERE ${c.sql} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, c.repl);
	return { ...resposta, data: linhas.map(normalizar) };
}

/** Relatório pelo número, só se o usuário o vê; ErroRepasse 'nao_encontrado' (404) se não. */
async function lerOuFalhar(id, acesso = {}) {
	const codigo = inteiro(id);
	const cf = condicaoItens(acesso);
	const c = condicao({ ids: String(codigo || 0) }, { acesso });
	const [r] = codigo ? await consultar(`SELECT ${CAMPOS(cf)} FROM ${filtros.FROM()} WHERE ${c.sql}`, c.repl) : [];
	if (!r) throw new ErroRepasse('nao_encontrado', 'Relatório de repasse personalizado não encontrado (pode ter sido excluído ou ser de uma empresa não liberada para você).');
	return normalizar(r);
}

/** Somas dos itens por tipo de lançamento, por empresa e no total (das empresas liberadas). */
async function somas(id, acesso = {}) {
	const cf = condicaoItens(acesso);
	const linhas = await consultar(`SELECT RI.TIPO_LANCAMENTO tipo, RI.FILIAL filial, COUNT(*) qtd, SUM(RI.VALOR_ALUGUEL) aluguel_bruto,
		SUM(RI.VALOR_DESCONTO) desconto, SUM(RI.VALOR_REPASSE) aluguel, SUM(RI.VALOR_IR) ir, SUM(RI.VALOR_TAXA) taxa, SUM(RI.VALOR_OUTROS) outros
		FROM repasse_personalizado RI WHERE RI.ID_ORDEM = :id${cf} GROUP BY RI.TIPO_LANCAMENTO, RI.FILIAL`, { id: inteiro(id) });
	const vazio = () => ({ qtd: 0, aluguel_bruto: 0, desconto: 0, aluguel: 0, ir: 0, taxa: 0, outros: 0, repasse: 0 });
	const somar = (alvo, l) => {
		for (const k of ['aluguel_bruto', 'desconto', 'aluguel', 'ir', 'taxa', 'outros']) alvo[k] = centavos(alvo[k] + n(l[k]));
		alvo.qtd += n(l.qtd);
		alvo.repasse = centavos(alvo.aluguel_bruto - alvo.desconto - alvo.ir - alvo.taxa);
	};
	const porTipo = new Map();
	const porFilial = new Map();
	const total = vazio();
	for (const l of linhas) {
		const nome = nomeTipo(l.tipo);
		if (!porTipo.has(nome)) porTipo.set(nome, { tipo: nome, ...vazio() });
		somar(porTipo.get(nome), l);
		if (!porFilial.has(n(l.filial))) porFilial.set(n(l.filial), { filial: n(l.filial), ...vazio() });
		somar(porFilial.get(n(l.filial)), l);
		somar(total, l);
	}
	return { por_tipo: [...porTipo.values()], por_filial: [...porFilial.values()].sort((a, b) => a.filial - b.filial), total };
}

/** Tributos das NFS-e (IRRF + PIS + COFINS + CSLL da pré-nota) por proprietário + ordem de repasse dos itens. */
async function tributosDosItens(itens) {
	const ordens = [...new Set(itens.map((i) => i.ordem_repasse).filter(Boolean))];
	const props = [...new Set(itens.map((i) => i.proprietario).filter(Boolean))];
	if (!ordens.length || !props.length) return [];
	const linhas = await consultar(`SELECT ps.LIG_ID_PROPRIETARIO proprietario, ps.LIG_ID_ORDEM_ADM ordem,
		COALESCE(ps.VALOR_IRRF, 0) + COALESCE(ps.VALOR_PIS, 0) + COALESCE(ps.VALOR_COFINS, 0) + COALESCE(ps.VALOR_CSLL, 0) tributos
		FROM prenota_servico ps WHERE ps.LIG_ID_ORDEM_ADM IN (${ordens.join(',')}) AND ps.LIG_ID_PROPRIETARIO IN (${props.join(',')})`);
	return linhas.map((l) => ({ proprietario: n(l.proprietario), ordem: n(l.ordem), tributos: centavos(l.tributos) }));
}

/** Soma dos tributos (uma linha por nota) das ordens de repasse em que o proprietário tem itens (relatorioRepassePersonalizado.fr3). */
function somaTributos(notas, proprietario, ordens) {
	return centavos(notas.filter((x) => x.proprietario === proprietario && ordens.has(x.ordem)).reduce((s, x) => s + x.tributos, 0));
}

/** GET /repasse_personalizado/:id/resumo — prévia: filtros, período/ordem, totais por tipo e por empresa, tributos, quem apurou. */
async function resumo(id, acesso = {}) {
	const r = await lerOuFalhar(id, acesso);
	const cf = condicaoItens(acesso);
	const [s, itens, [o]] = await Promise.all([
		somas(r.id, acesso),
		consultar(`SELECT DISTINCT RI.ID_PROPRIETARIO proprietario, RI.ID_ORDEM_ADM ordem_repasse FROM repasse_personalizado RI WHERE RI.ID_ORDEM = :id${cf}`, { id: r.id }),
		r.ordem_repasse ? consultar(`SELECT TRIM(DESCRICAO) descricao, SITUACAO situacao, ${dataSql('DATA_REFER_FATUR')} data_refer_fatur FROM ordens_contrato_adm WHERE ID_ORDEM = :o`, { o: r.ordem_repasse }) : [[]],
	]);
	const lista = itens.map((i) => ({ proprietario: n(i.proprietario), ordem_repasse: n(i.ordem_repasse) }));
	const notas = await tributosDosItens(lista);
	const proprietarios = [...new Set(lista.map((i) => i.proprietario))];
	const tributos = centavos(proprietarios.reduce((soma, p) => soma + somaTributos(notas, p, new Set(lista.filter((i) => i.proprietario === p).map((i) => i.ordem_repasse))), 0));
	const restrito = r.filial === 0 && Array.isArray(acesso.filiais);
	return {
		...r,
		somas: s,
		qtd_proprietarios: proprietarios.length,
		qtd_ordens_repasse: new Set(lista.map((i) => i.ordem_repasse)).size,
		tributos,
		total_final: centavos(s.total.repasse + tributos + s.total.outros),
		ordem_info: o && o.descricao !== undefined ? { descricao: t(o.descricao), situacao: t(o.situacao), data_refer_fatur: o.data_refer_fatur || '' } : null,
		somente_liberadas: restrito,
	};
}

/** Itens apurados do relatório (das empresas liberadas), com os nomes, na ordem do relatório do desktop (vencimento). */
async function itens(id, acesso = {}, { ordem = 'vencimento', somenteComEmpresa = false } = {}) {
	const r = await lerOuFalhar(id, acesso);
	const cf = condicaoItens(acesso);
	const ordemSql = ordem === 'referencia'
		? 'CONCAT(SUBSTRING(RI.DATA_REFER, 4, 4), SUBSTRING(RI.DATA_REFER, 1, 2)) DESC, RI.ID_ORDEM_ADM, RI.LISTA_IMOVEIS'
		: 'RI.VENCIMENTO, RI.ID_ORDEM_ADM, RI.LISTA_IMOVEIS';
	const filtroRel = [];
	// O relatório do desktop repete os filtros do relatório nos itens e não imprime item sem empresa
	if (somenteComEmpresa) filtroRel.push('RI.FILIAL <> 0');
	if (r.proprietario) filtroRel.push(`RI.ID_PROPRIETARIO = ${r.proprietario}`);
	if (r.locatario) filtroRel.push(`RI.ID_LOCATARIO = ${r.locatario}`);
	const linhas = await consultar(`SELECT RI.ID id, RI.FILIAL filial, RI.ID_PROPRIETARIO proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_razao,
		TRIM(F.NOME_FANTASIA) proprietario_fantasia, RI.ID_ORDEM_ADM ordem_repasse, RI.ID_LOCACAO locacao, RI.ID_LOCATARIO locatario,
		TRIM(C.NOME) locatario_razao, TRIM(C.APELIDO) locatario_apelido, RI.ID_IMOVEL imovel, TRIM(RI.LISTA_IMOVEIS) lista_imoveis,
		TRIM(RI.DATA_REFER) data_refer, TRIM(RI.TIPO_LANCAMENTO) tipo, RI.DECIMO decimo, ${dataSql('RI.VENCIMENTO')} vencimento,
		RI.VALOR_ALUGUEL aluguel_bruto, RI.VALOR_DESCONTO desconto, RI.VALOR_REPASSE aluguel, RI.VALOR_IR ir, RI.VALOR_TAXA taxa,
		RI.VALOR_OUTROS outros, RI.VALOR_REPASSE_EXTRAS repasse_extras, RI.CT_RECEB_GERADOR ct_receb, RI.ID_ORDEM_LOCACAO ordem_locacao
		FROM repasse_personalizado RI
		LEFT JOIN ${filtros.publico()}.cad_forn F ON F.CODIGO = RI.ID_PROPRIETARIO
		LEFT JOIN ${filtros.publico()}.cad_clie C ON C.CODIGO = RI.ID_LOCATARIO
		WHERE RI.ID_ORDEM = :id${cf}${filtroRel.length ? ` AND ${filtroRel.join(' AND ')}` : ''}
		ORDER BY F.RAZAO_SOCIAL, RI.ID_PROPRIETARIO, RI.FILIAL, ${ordemSql}, RI.ID`, { id: r.id });
	return {
		relatorio: r,
		itens: linhas.map((l) => {
			const bruto = centavos(l.aluguel_bruto);
			const desconto = centavos(l.desconto);
			const ir = centavos(l.ir);
			const taxa = centavos(l.taxa);
			return {
				id: n(l.id), filial: n(l.filial), proprietario: n(l.proprietario),
				proprietario_nome: nomeValido(l.proprietario_razao) || nomeValido(l.proprietario_fantasia) || `Fornecedor ${n(l.proprietario)}`,
				ordem_repasse: n(l.ordem_repasse), locacao: n(l.locacao), locatario: n(l.locatario),
				locatario_nome: n(l.locatario) ? nomeValido(l.locatario_razao) || nomeValido(l.locatario_apelido) || `Cliente ${n(l.locatario)}` : '',
				locatario_apelido: nomeValido(l.locatario_apelido),
				imovel: n(l.imovel), lista_imoveis: t(l.lista_imoveis) === '0' ? '' : t(l.lista_imoveis), data_refer: t(l.data_refer),
				tipo: t(l.tipo), tipo_nome: nomeTipo(l.tipo), decimo: t(l.decimo) === 'S' ? 'S' : 'N', vencimento: l.vencimento || '',
				aluguel_bruto: bruto, desconto, aluguel: centavos(l.aluguel), ir, taxa, outros: centavos(l.outros), repasse_extras: centavos(l.repasse_extras),
				repasse: centavos(bruto - desconto - ir - taxa), ct_receb: n(l.ct_receb), ordem_locacao: n(l.ordem_locacao),
			};
		}),
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Relatório (relatorioRepassePersonalizado.fr3)
 * ------------------------------------------------------------------------------------------------------------- */

async function empresa(filial) {
	const [e] = await consultar(`SELECT FILIAL codigo, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj,
		TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro,
		TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(EMAIL) email
		FROM empresas WHERE FILIAL = :filial`, { filial: n(filial) });
	return e ? { ...e, codigo: n(e.codigo) } : null;
}

const totaisZerados = () => ({ qtd: 0, aluguel_bruto: 0, desconto: 0, aluguel: 0, ir: 0, taxa: 0, repasse: 0, outros: 0, tributos: 0, total_final: 0 });
function acumular(alvo, item) {
	alvo.qtd += 1;
	for (const k of ['aluguel_bruto', 'desconto', 'aluguel', 'ir', 'taxa', 'repasse', 'outros']) alvo[k] = centavos(alvo[k] + item[k]);
}
const fechar = (tt) => ({ ...tt, total_final: centavos(tt.repasse + tt.tributos + tt.outros) });

/**
 * GET /repasse_personalizado/:id/relatorio — dados do relatório: grupo proprietário (com subgrupo empresa), itens na
 * ordem pedida (vencimento ou referência), detalhes dos extras (opcional), subtotais com os tributos das NFS-e e o total
 * geral. o: { ordem: 'vencimento'|'referencia', extras: true|false } (sem `extras`, o gravado no relatório).
 */
async function relatorio(id, acesso = {}, o = {}) {
	const ordem = o.ordem === 'referencia' ? 'referencia' : 'vencimento';
	const { relatorio: r, itens: lista } = await itens(id, acesso, { ordem, somenteComEmpresa: true });
	const comExtras = o.extras === undefined ? r.exibir_extras === 'S' : !!o.extras;

	// Detalhes dos extras: lançamentos da ordem + imóvel + proprietário fora dos tipos de repasse (só nos itens com outros)
	const extrasPorItem = new Map();
	if (comExtras) {
		const alvos = lista.filter((i) => i.outros !== 0 || i.repasse_extras !== 0);
		const ordens = [...new Set(alvos.map((i) => i.ordem_repasse))];
		const props = [...new Set(alvos.map((i) => i.proprietario))];
		const mvto = ordens.length ? await consultar(`SELECT m.ID_CONTROLE id, m.LIG_ID_ORDEM_ADM ordem, m.LIG_ID_PROPRIETARIO proprietario, m.LIG_ID_IMOVEL imovel,
			TRIM(b.NUMERO) imovel_nome, m.LIG_ID_SERVICO servico, TRIM(s.APLICACAO) servico_nome, m.DEB_CRE deb_cre, m.VALOR valor
			FROM mvto_contrato_adm m
			LEFT JOIN boxes b ON b.ID_BOX = m.LIG_ID_IMOVEL
			LEFT JOIN ${filtros.publico()}.cad_serv s ON s.CODIGO = m.LIG_ID_SERVICO
			WHERE m.LIG_ID_ORDEM_ADM IN (${ordens.join(',')}) AND m.LIG_ID_PROPRIETARIO IN (${props.join(',')})
			  AND m.TIPO_LANCAMENTO NOT IN ${TIPOS_SEM_EXTRAS}
			ORDER BY m.LIG_ID_IMOVEL, m.ID_CONTROLE`) : [];
		for (const i of alvos) {
			const linhas = mvto.filter((m) => n(m.ordem) === i.ordem_repasse && n(m.proprietario) === i.proprietario && n(m.imovel) === i.imovel)
				.map((m) => ({
					imovel: n(m.imovel), imovel_nome: t(m.imovel_nome), servico: n(m.servico), servico_nome: t(m.servico_nome),
					deb_cre: t(m.deb_cre).toUpperCase(), valor: centavos(m.valor),
				}));
			if (linhas.length) {
				extrasPorItem.set(i.id, {
					linhas,
					total: centavos(linhas.reduce((s, m) => s + (m.deb_cre === 'C' ? m.valor : -m.valor), 0)),
				});
			}
		}
	}

	const notas = await tributosDosItens(lista);
	const proprietarios = [];
	const geral = totaisZerados();
	for (const item of lista) {
		let p = proprietarios[proprietarios.length - 1];
		if (!p || p.codigo !== item.proprietario) {
			p = { codigo: item.proprietario, nome: item.proprietario_nome, filiais: [], totais: totaisZerados(), _ordens: new Set() };
			proprietarios.push(p);
		}
		let f = p.filiais[p.filiais.length - 1];
		if (!f || f.filial !== item.filial) {
			f = { filial: item.filial, itens: [], totais: totaisZerados(), _ordens: new Set() };
			p.filiais.push(f);
		}
		const extras = extrasPorItem.get(item.id);
		f.itens.push({ ...item, extras: extras ? extras.linhas : [], total_extras: extras ? extras.total : 0 });
		acumular(f.totais, item);
		acumular(p.totais, item);
		acumular(geral, item);
		f._ordens.add(item.ordem_repasse);
		p._ordens.add(item.ordem_repasse);
	}
	for (const p of proprietarios) {
		for (const f of p.filiais) {
			f.totais.tributos = somaTributos(notas, p.codigo, f._ordens);
			f.totais = fechar(f.totais);
			delete f._ordens;
		}
		p.totais.tributos = somaTributos(notas, p.codigo, p._ordens);
		p.totais = fechar(p.totais);
		geral.tributos = centavos(geral.tributos + p.totais.tributos);
		delete p._ordens;
	}

	const nomeEmpresa = r.filial ? `${r.filial} - ${r.empresa_nome}` : 'Todas';
	const partes = [`Relatório: ${r.id}`, `Empresa: ${nomeEmpresa}`];
	if (r.proprietario) partes.push(`Proprietário: ${r.proprietario} - ${r.proprietario_nome}`);
	if (r.locatario) partes.push(`Locatário: ${r.locatario} - ${r.locatario_nome}`);
	if (r.ordem_repasse) partes.push(`Ordem de repasse: ${r.ordem_repasse}${r.ordem_descricao ? ` - ${r.ordem_descricao}` : ''}`);
	if (r.data_pag_inicial || r.data_pag_final) partes.push(`Pagamento de ${br(r.data_pag_inicial) || '?'} a ${br(r.data_pag_final) || '?'}`);
	partes.push(`Ordem: ${ordem === 'referencia' ? 'referência' : 'vencimento'}`);
	if (r.filial === 0 && Array.isArray(acesso.filiais)) partes.push('Só as empresas liberadas para você');

	return {
		relatorio: r,
		empresa: r.filial ? await empresa(r.filial) : null,
		opcoes: { ordem, extras: comExtras },
		filtros: partes.join(' · '),
		proprietarios,
		total_geral: fechar(geral),
		qtd_itens: lista.length,
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Opções e busca das ordens de repasse
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * GET /repasse_personalizado/opcoes — empresas liberadas e a empresa inicial da apuração: com o parâmetro "Exigir empresa"
 * (principal.parametros.EXIGIR_EMPRESA = S) a apuração nova abre com a empresa do login, como o desktop
 * (u_relRepassePersonalizado.FormShow); sem ele, com todas as empresas.
 */
async function opcoes(empresas, filialDoLogin = 0) {
	const [p] = await consultar('SELECT EXIGIR_EMPRESA e FROM parametros LIMIT 1').catch(() => []);
	const exigir = p && t(p.e).toUpperCase() === 'S' ? 'S' : 'N';
	const doLogin = empresas.some((e) => e.filial === n(filialDoLogin)) ? n(filialDoLogin) : 0;
	return { empresas, exigir_empresa: exigir, filial_inicial: exigir === 'S' ? doLogin : 0 };
}

const SITUACOES_ORDEM = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };

/** GET /repasse_personalizado/ordens_repasse — busca das ordens de repasse das empresas liberadas (modal da apuração). */
async function ordensRepasse(q = {}, acesso = {}) {
	const where = ['O.ID_ORDEM > 0'];
	const repl = {};
	const cf = condicaoItens(acesso, 'O.LIG_ID_FILIAL');
	if (cf) where.push(cf.replace(/^\s*AND\s+/i, ''));
	if (inteiro(q.filial)) { where.push('O.LIG_ID_FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (inteiro(q.ids || q.id)) { where.push('O.ID_ORDEM = :id'); repl.id = inteiro(q.ids || q.id); }
	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['O.DESCRICAO LIKE :texto'];
		if (/^\d+$/.test(texto)) { busca.unshift('O.ID_ORDEM = :numero'); repl.numero = Number(texto); }
		where.push(`(${busca.join(' OR ')})`);
	}
	const [tot] = await consultar(`SELECT COUNT(*) total FROM ordens_contrato_adm O WHERE ${where.join(' AND ')}`, repl);
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
	const linhas = await consultar(`SELECT O.ID_ORDEM codigo, TRIM(O.DESCRICAO) descricao, O.LIG_ID_FILIAL filial, COALESCE(O.SITUACAO, 'A') situacao,
		${dataSql('O.DATA_PGTO_INICIAL')} data_pgto_inicial, ${dataSql('O.DATA_PGTO_FINAL')} data_pgto_final, ${dataSql('O.DATA_REFER_FATUR')} data_refer_fatur,
		(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = O.LIG_ID_FILIAL) empresa_nome
		FROM ordens_contrato_adm O WHERE ${where.join(' AND ')} ORDER BY O.ID_ORDEM DESC LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, repl);
	return {
		total: n(tot.total),
		data: linhas.map((l) => ({
			codigo: n(l.codigo), descricao: t(l.descricao), filial: n(l.filial), empresa_nome: t(l.empresa_nome), situacao: t(l.situacao),
			situacao_nome: SITUACOES_ORDEM[t(l.situacao)] || t(l.situacao), data_pgto_inicial: l.data_pgto_inicial || '', data_pgto_final: l.data_pgto_final || '',
			data_refer_fatur: l.data_refer_fatur || '',
		})),
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Apuração
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * Confere e completa os filtros da apuração. d: { filial, proprietario, locatario, ordem_repasse, data_pag_inicial,
 * data_pag_final, exibir_extras }. Com a ordem de repasse, a empresa e o período são os da ordem (como o desktop).
 * Devolve os parâmetros prontos ou lança ErroRepasse 'invalido' (422) com a lista dos problemas.
 */
async function validar(d = {}, acesso = {}) {
	const erros = [];
	const p = {
		filial: Math.max(parseInt(d.filial, 10) || 0, 0),
		proprietario: inteiro(d.proprietario),
		locatario: inteiro(d.locatario),
		ordem_repasse: inteiro(d.ordem_repasse),
		data_pag_inicial: dataIso(d.data_pag_inicial),
		data_pag_final: dataIso(d.data_pag_final),
		exibir_extras: d.exibir_extras === false || t(d.exibir_extras).toUpperCase() === 'N' ? 'N' : 'S',
	};
	if (p.ordem_repasse) {
		const [o] = await consultar(`SELECT ID_ORDEM id, LIG_ID_FILIAL filial, ${dataSql('DATA_PGTO_INICIAL')} inicio, ${dataSql('DATA_PGTO_FINAL')} fim
			FROM ordens_contrato_adm WHERE ID_ORDEM = :o`, { o: p.ordem_repasse });
		if (!o || !liberada(acesso, o.filial)) erros.push(`Ordem de repasse ${p.ordem_repasse} não encontrada nas empresas liberadas para você.`);
		else {
			p.filial = n(o.filial);
			p.data_pag_inicial = o.inicio || '';
			p.data_pag_final = o.fim || '';
		}
	} else {
		// Sem ordem de repasse, o período de pagamento é o filtro
		if (!p.data_pag_inicial || !p.data_pag_final) erros.push('Informe o período de pagamento (data inicial e final) ou a ordem de repasse.');
		else if (p.data_pag_inicial > p.data_pag_final) erros.push('A data inicial do pagamento é maior que a final.');
	}
	if (p.filial) {
		const [e] = await consultar('SELECT FILIAL f FROM empresas WHERE FILIAL = :f', { f: p.filial });
		if (!e) erros.push(`Empresa ${p.filial} não encontrada.`);
		else if (!liberada(acesso, p.filial)) erros.push(`A empresa ${p.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	if (p.proprietario) {
		const [f] = await consultar(`SELECT CODIGO c FROM ${filtros.publico()}.cad_forn WHERE CODIGO = :c`, { c: p.proprietario });
		if (!f) erros.push(`Proprietário ${p.proprietario} não encontrado em Cadastros > Fornecedores.`);
	}
	if (p.locatario) {
		const [c] = await consultar(`SELECT CODIGO c FROM ${filtros.publico()}.cad_clie WHERE CODIGO = :c`, { c: p.locatario });
		if (!c) erros.push(`Locatário ${p.locatario} não encontrado em Cadastros > Clientes.`);
	}
	if (erros.length) throw new ErroRepasse('invalido', erros.join(' '), { erros });
	return p;
}

/** Outro relatório com os mesmos filtros (mesma ordem de repasse ou, sem ordem, o mesmo período): o número, ou 0. */
async function duplicado(p, id = 0, opcoes = {}) {
	const repl = { filial: p.filial, prop: p.proprietario, loc: p.locatario, id: n(id) };
	let periodo;
	if (p.ordem_repasse) {
		periodo = 'R.ID_ORDEM_ADM = :ordem';
		repl.ordem = p.ordem_repasse;
	} else {
		periodo = 'R.ID_ORDEM_ADM = 0 AND R.DATA_PAG_INICIAL = :ini AND R.DATA_PAG_FINAL = :fim';
		repl.ini = p.data_pag_inicial;
		repl.fim = p.data_pag_final;
	}
	const [r] = await consultar(`SELECT R.ID_ORDEM id FROM ordem_repasse_personalizado R WHERE R.FILIAL = :filial AND R.ID_PROPRIETARIO = :prop
		AND R.ID_LOCATARIO = :loc AND ${periodo} AND R.ID_ORDEM <> :id ORDER BY R.ID_ORDEM LIMIT 1`, repl, opcoes);
	return r ? n(r.id) : 0;
}

/** Relatório de todas as empresas com itens de empresas não liberadas ao usuário: não pode ser reapurado nem excluído por ele. */
async function itensForaDasLiberadas(id, acesso = {}) {
	if (!Array.isArray(acesso.filiais)) return [];
	const fora = condicaoItens(acesso, 'RI.FILIAL').replace(' AND ', ' AND NOT ');
	const linhas = await consultar(`SELECT DISTINCT RI.FILIAL f FROM repasse_personalizado RI WHERE RI.ID_ORDEM = :id${fora.includes('1 = 0') ? '' : fora}`, { id: n(id) });
	return linhas.map((l) => n(l.f));
}

/*
 * Referência do lançamento (DataReferencia do desktop): pelo título a receber gerador (mvto_locacoes.LIG_CODIGO_CT_RECEB,
 * só se > 0); sem ela, pelo tipo: faturamento (locacao_faturloja), aluguel (locacao_decimo no 13º, senão
 * locacao_parcelas) ou extra / res sperata (mvto_locacoes da ordem de aluguel). "MM/AAAA" ou vazio.
 */
async function dataReferencia(ctReceb, ordemLocacao, tipo, decimo, cache) {
	const chave = `${ctReceb}|${ordemLocacao}|${tipo}|${decimo}`;
	if (cache.has(chave)) return cache.get(chave);
	const mesAno = (d) => (dataIso(d) ? `${dataIso(d).slice(5, 7)}/${dataIso(d).slice(0, 4)}` : '');
	let ref = '';
	if (ctReceb > 0) {
		const [l] = await consultar('SELECT DATA_REFER r FROM mvto_locacoes WHERE LIG_CODIGO_CT_RECEB = :c ORDER BY ID_CONTROLE LIMIT 1', { c: ctReceb });
		ref = l ? t(l.r) : '';
	}
	if (!ref) {
		if (tipo === 'RF' || tipo === 'RFF') {
			const [l] = await consultar('SELECT MES_REF m, ANO_REF a FROM locacao_faturloja WHERE LIG_ID_ORDEM = :o ORDER BY ID_CONTROLE LIMIT 1', { o: ordemLocacao });
			if (l && (n(l.m) || n(l.a))) ref = `${String(n(l.m)).padStart(2, '0')}/${String(n(l.a)).padStart(4, '0')}`;
		} else if (tipo === 'RA') {
			const [l] = decimo === 'S'
				? await consultar(`SELECT ${dataSql('DATA_INICIAL_PERIODO')} d FROM locacao_decimo WHERE LIG_ID_ORDEM = :o ORDER BY ID_CONTROLE LIMIT 1`, { o: ordemLocacao })
				: await consultar(`SELECT ${dataSql('DATA_INICIAL_CALCULO')} d FROM locacao_parcelas WHERE LIG_ID_ORDEM = :o ORDER BY ID_CONTROLE LIMIT 1`, { o: ordemLocacao });
			ref = l ? mesAno(l.d) : '';
		} else if (['RE', 'REE', 'RR', 'RRR'].includes(tipo)) {
			const [l] = await consultar('SELECT DATA_REFER r, EXERCICIO e, COMPETENCIA c FROM mvto_locacoes WHERE LIG_ID_ORDEM = :o ORDER BY ID_CONTROLE LIMIT 1', { o: ordemLocacao });
			if (l) ref = t(l.r) || (n(l.c) || n(l.e) ? `${String(n(l.c)).padStart(2, '0')}/${String(n(l.e)).padStart(4, '0')}` : '');
		}
	}
	ref = ref.slice(0, 8);
	cache.set(chave, ref);
	return ref;
}

/** Nomes dos imóveis da locação (locacao_imoveis + boxes, por número, separados por ", ") ou do imóvel sem locação. */
async function listaImoveis(locacao, imovel, cache) {
	const chave = `${locacao}|${imovel}`;
	if (cache.has(chave)) return cache.get(chave);
	let linhas = [];
	if (locacao > 0) {
		linhas = await consultar(`SELECT BO.NUMERO nome FROM locacao_imoveis A LEFT JOIN boxes BO ON BO.ID_BOX = A.LIG_ID_IMOVEL
			WHERE A.LIG_ID_LOCACAO = :l ORDER BY BO.NUMERO`, { l: locacao });
	} else if (imovel > 0) {
		linhas = await consultar('SELECT BO.NUMERO nome FROM boxes BO WHERE BO.ID_BOX = :i', { i: imovel });
	}
	const lista = linhas.map((l) => t(l.nome)).join(', ').slice(0, 255);
	cache.set(chave, lista);
	return lista;
}

/**
 * Soma o movimento de um par imóvel + locação (passo 3) e devolve o item a gravar ou null (soma zero).
 * `linhas`: movimento da ordem e do proprietário do par, na ordem de ID_CONTROLE (já filtrado pelo locatário).
 */
async function somarPar(grupo, par, linhas, caches) {
	if (!linhas.length) return null;
	const c = { aluguel: 0, desconto: 0, taxa: 0, ir: 0, outros: 0 }; // em centavos
	const cent = (v) => Math.round((Number(v) || 0) * 100);
	let tipoItem = '';
	let ultimoRepasse = null;
	for (const m of linhas) {
		const tipo = t(m.tipo).toUpperCase();
		const credito = t(m.deb_cre).toUpperCase() === 'C';
		if (TIPOS_REPASSE.includes(tipo)) {
			ultimoRepasse = m;
			c.desconto += cent(m.valor_desconto);
			// RRR é gravado com o valor em VALOR (VALOR_ALUGUEL fica 0), como o faturamento de loja
			if (tipo === 'RF' || tipo === 'RFF' || tipo === 'RRR') c.aluguel += cent(m.valor);
			else if (tipo === 'RE' || tipo === 'REE') c.outros += credito ? cent(m.valor) : -cent(m.valor);
			else c.aluguel += cent(m.valor_aluguel);
			tipoItem = tipo;
		} else if (tipo === 'TA') {
			c.taxa += cent(m.valor);
		} else if (tipo === 'IR') {
			c.ir += cent(m.valor);
		} else if (tipo === 'EX') {
			tipoItem = tipo;
			c.outros += credito ? cent(m.valor) : -cent(m.valor);
		}
	}
	if (c.aluguel + c.desconto + c.taxa + c.ir + c.outros === 0) return null;
	const ultima = linhas[linhas.length - 1];
	const dataRefer = ultimoRepasse
		? await dataReferencia(n(ultimoRepasse.ct_receb), n(ultimoRepasse.ordem_locacao), t(ultimoRepasse.tipo).toUpperCase(), t(ultimoRepasse.decimo).toUpperCase(), caches.referencia)
		: '';
	return {
		filial: grupo.filial,
		proprietario: grupo.proprietario,
		ordem_repasse: grupo.ordem,
		locacao: n(ultima.locacao),
		imovel: n(ultima.imovel),
		locatario: n(ultima.locatario),
		ct_receb: n(ultima.ct_receb),
		ordem_locacao: n(ultima.ordem_locacao),
		decimo: t(ultima.decimo).toUpperCase() === 'S' ? 'S' : 'N',
		vencimento: ultima.vencimento || '',
		lista_imoveis: await listaImoveis(par.locacao, par.imovel, caches.imoveis),
		data_refer: dataRefer,
		tipo: tipoItem,
		aluguel: c.aluguel / 100,
		desconto: c.desconto / 100,
		taxa: c.taxa / 100,
		ir: c.ir / 100,
		outros: c.outros / 100,
		repasse: (c.aluguel - c.desconto) / 100,
	};
}

/** Passos 1 a 4 da apuração (só leitura): os itens que seriam gravados com os filtros `p` (já validados). */
async function calcular(p, acesso = {}) {
	const where = ['b.LIG_ID_ORDEM_ADM > 0'];
	const repl = {};
	if (p.filial) { where.push('p.FILIAL = :filial'); repl.filial = p.filial; }
	const cf = condicaoItens(acesso, 'p.FILIAL');
	if (cf) where.push(cf.replace(/^\s*AND\s+/i, ''));
	if (p.proprietario) { where.push('p.FORNECEDOR = :prop'); repl.prop = p.proprietario; }
	if (p.ordem_repasse) { where.push('b.LIG_ID_ORDEM_ADM = :ordem'); repl.ordem = p.ordem_repasse; } else {
		where.push('p.DATA_PGTO >= :ini AND p.DATA_PGTO <= :fim');
		repl.ini = p.data_pag_inicial;
		repl.fim = p.data_pag_final;
	}
	// 1) Um título de repasse por empresa + ordem de repasse + proprietário
	const grupos = await consultar(`SELECT p.FILIAL filial, MIN(p.CODIGO) codigo, p.FORNECEDOR proprietario, b.LIG_ID_ORDEM_ADM ordem
		FROM ${filtros.financeiro()}.ct_pagar p
		INNER JOIN contrato_adm_ct_pagar b ON b.LIG_CODIGO_CT_PAGAR = p.CODIGO
		WHERE ${where.join(' AND ')}
		GROUP BY p.FILIAL, b.LIG_ID_ORDEM_ADM, p.FORNECEDOR ORDER BY p.FILIAL, codigo`, repl);

	const caches = { referencia: new Map(), imoveis: new Map() };
	const movimentos = new Map();
	const itensApurados = [];
	for (const g of grupos) {
		const grupo = { filial: n(g.filial), proprietario: n(g.proprietario), ordem: n(g.ordem) };
		const chave = `${grupo.ordem}|${grupo.proprietario}`;
		if (!movimentos.has(chave)) {
			movimentos.set(chave, await consultar(`SELECT m.ID_CONTROLE id, m.VALOR valor, m.DEB_CRE deb_cre, m.TIPO_LANCAMENTO tipo, m.LIG_ID_IMOVEL imovel,
				m.LIG_ID_LOCACAO locacao, m.LIG_ID_ORDEM_LOCACAO ordem_locacao, m.LIG_CODIGO_CT_RECEB_GERADOR ct_receb, m.DECIMO decimo,
				m.VALOR_DESCONTO valor_desconto, m.VALOR_ALUGUEL valor_aluguel, ${dataSql('m.VENCIMENTO')} vencimento, lo.LIG_ID_LOCATARIO locatario
				FROM mvto_contrato_adm m LEFT JOIN locacoes lo ON lo.ID_LOCACAO = m.LIG_ID_LOCACAO
				WHERE m.LIG_ID_ORDEM_ADM = :ordem AND m.LIG_ID_PROPRIETARIO = :prop ORDER BY m.ID_CONTROLE`, { ordem: grupo.ordem, prop: grupo.proprietario }));
		}
		const mvto = movimentos.get(chave);
		// 2) Pares imóvel + locação do movimento da ordem e do proprietário (ordem: locação, imóvel)
		const pares = [];
		const vistos = new Set();
		for (const m of mvto) {
			const par = { locacao: n(m.locacao), imovel: n(m.imovel) };
			const k = `${par.locacao}|${par.imovel}`;
			if (!vistos.has(k)) { vistos.add(k); pares.push(par); }
		}
		pares.sort((a, b) => a.locacao - b.locacao || a.imovel - b.imovel);
		// 3) Movimento de cada par (imóvel e locação iguais; vínculo nulo não casa, como no desktop) e do locatário filtrado
		for (const par of pares) {
			const linhas = mvto.filter((m) => m.imovel !== null && m.locacao !== null && n(m.imovel) === par.imovel && n(m.locacao) === par.locacao
				&& (!p.locatario || (m.locatario !== null && n(m.locatario) === p.locatario)));
			const item = await somarPar(grupo, par, linhas, caches);
			if (item) itensApurados.push(item);
		}
	}
	return itensApurados;
}

function totaisDosItens(lista) {
	const s = { qtd: lista.length, aluguel: 0, desconto: 0, ir: 0, taxa: 0, outros: 0, repasse: 0 };
	for (const i of lista) for (const k of ['aluguel', 'desconto', 'ir', 'taxa', 'outros']) s[k] = centavos(s[k] + i[k]);
	s.repasse = centavos(s.aluguel - s.desconto - s.ir - s.taxa);
	s.proprietarios = new Set(lista.map((i) => i.proprietario)).size;
	return s;
}

/** Situação gravada do relatório (o "antes"/"depois" da auditoria). */
async function situacaoParaLog(id, acesso = {}) {
	const r = await lerOuFalhar(id, acesso);
	const s = await somas(r.id, acesso);
	return { relatorio: r, totais: s.total };
}

const TRAVA = () => `repasse_personalizado_${bancoEmpresa.prefixo()}`;

/**
 * Apura e grava (novo ou reapurar `id`). Devolve { id, novo, itens, totais, antes, depois }. Erros: 'invalido' (422),
 * 'nao_encontrado' (404), 'duplicado' e 'bloqueado' (409), 'sem_resultado' (422, nada gravado).
 */
async function apurar(dados = {}, { acesso = {}, usuario = 0, id = 0 } = {}) {
	const codigo = inteiro(id);
	let antes = null;
	if (codigo) {
		antes = await situacaoParaLog(codigo, acesso);
		const fora = await itensForaDasLiberadas(codigo, acesso);
		if (fora.length) {
			throw new ErroRepasse('bloqueado', `O relatório ${codigo} tem itens de empresas que não estão liberadas para você (${fora.join(', ')}): só quem tem essas empresas liberadas pode reapurá-lo.`);
		}
	}
	const p = await validar(dados, acesso);
	const anterior = await duplicado(p, codigo);
	if (anterior) throw new ErroRepasse('duplicado', `Este período já foi apurado no relatório ${anterior}.`, { relatorio: anterior });

	const lista = await calcular(p, acesso);
	if (!lista.length) {
		throw new ErroRepasse('sem_resultado', 'Nenhum repasse encontrado para os filtros informados. A apuração não foi gravada.');
	}

	const dataHoje = hoje();
	const gravado = await principal.transaction(async (transaction) => {
		const op = { transaction };
		const [trava] = await consultar('SELECT GET_LOCK(:nome, 30) ok', { nome: TRAVA() }, op);
		if (!trava || n(trava.ok) !== 1) throw new ErroRepasse('bloqueado', 'Outra apuração do repasse personalizado está em andamento. Tente de novo em instantes.');
		try {
			// De novo dentro da trava: outra pessoa pode ter apurado o mesmo período enquanto esta apuração calculava
			const repetido = await duplicado(p, codigo, op);
			if (repetido) throw new ErroRepasse('duplicado', `Este período já foi apurado no relatório ${repetido}.`, { relatorio: repetido });
			const campos = {
				filial: p.filial, prop: p.proprietario, loc: p.locatario, ordem: p.ordem_repasse, usuario: n(usuario), extras: p.exibir_extras,
				ini: p.data_pag_inicial || null, fim: p.data_pag_final || null, cadastro: dataHoje,
			};
			let numero = codigo;
			if (codigo) {
				await executar('DELETE FROM repasse_personalizado WHERE ID_ORDEM = :id', { id: codigo }, op);
				await executar(`UPDATE ordem_repasse_personalizado SET FILIAL = :filial, ID_PROPRIETARIO = :prop, ID_LOCATARIO = :loc, ID_ORDEM_ADM = :ordem,
					ID_USUARIO = :usuario, EXIBIR_EXTRAS = :extras, DATA_PAG_INICIAL = :ini, DATA_PAG_FINAL = :fim, DATA_CADASTRO = :cadastro
					WHERE ID_ORDEM = :id`, { ...campos, id: codigo }, op);
			} else {
				const [novoId] = await principal.query(`INSERT INTO ordem_repasse_personalizado (FILIAL, ID_PROPRIETARIO, ID_LOCATARIO, ID_ORDEM_ADM, ID_USUARIO,
					EXIBIR_EXTRAS, DATA_PAG_INICIAL, DATA_PAG_FINAL, DATA_CADASTRO) VALUES (:filial, :prop, :loc, :ordem, :usuario, :extras, :ini, :fim, :cadastro)`,
				{ replacements: campos, type: QueryTypes.INSERT, transaction });
				numero = n(novoId);
				if (!numero) throw new Error('O relatório não recebeu número.');
			}
			// Itens em blocos de 300 linhas
			for (let i = 0; i < lista.length; i += 300) {
				const bloco = lista.slice(i, i + 300);
				const valores = [];
				const repl = {};
				bloco.forEach((it, j) => {
					const k = `i${j}`;
					valores.push(`(:${k}o, :${k}f, :${k}p, :${k}l, :${k}a, :${k}t, :${k}u, :${k}m, :${k}c, :${k}ol, :${k}li, :${k}dr, :${k}tp, :${k}de,
						:${k}vr, :${k}va, :${k}vd, :${k}vi, :${k}vt, :${k}vo, :${k}ve, :${k}dp)`);
					Object.assign(repl, {
						[`${k}o`]: numero, [`${k}f`]: it.filial, [`${k}p`]: it.proprietario, [`${k}l`]: it.locacao, [`${k}a`]: it.ordem_repasse,
						[`${k}t`]: it.locatario, [`${k}u`]: n(usuario), [`${k}m`]: it.imovel, [`${k}c`]: it.ct_receb, [`${k}ol`]: it.ordem_locacao,
						[`${k}li`]: it.lista_imoveis, [`${k}dr`]: it.data_refer, [`${k}tp`]: it.tipo, [`${k}de`]: it.decimo, [`${k}vr`]: it.repasse,
						[`${k}va`]: it.aluguel, [`${k}vd`]: it.desconto, [`${k}vi`]: it.ir, [`${k}vt`]: it.taxa, [`${k}vo`]: it.outros,
						[`${k}ve`]: it.vencimento || '0000-00-00', [`${k}dp`]: dataHoje,
					});
				});
				await executar(`INSERT INTO repasse_personalizado (ID_ORDEM, FILIAL, ID_PROPRIETARIO, ID_LOCACAO, ID_ORDEM_ADM, ID_LOCATARIO, ID_USUARIO,
					ID_IMOVEL, CT_RECEB_GERADOR, ID_ORDEM_LOCACAO, LISTA_IMOVEIS, DATA_REFER, TIPO_LANCAMENTO, DECIMO, VALOR_REPASSE, VALOR_ALUGUEL,
					VALOR_DESCONTO, VALOR_IR, VALOR_TAXA, VALOR_OUTROS, VENCIMENTO, DATA_PROCESSAMENTO) VALUES ${valores.join(', ')}`, repl, op);
			}
			return numero;
		} finally {
			await consultar('SELECT RELEASE_LOCK(:nome) ok', { nome: TRAVA() }, op).catch(() => null);
		}
	});
	const depois = await situacaoParaLog(gravado, acesso);
	return { id: gravado, novo: !codigo, itens: lista.length, totais: totaisDosItens(lista), antes, depois };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Exclusão (tudo ou nada)
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * Exclui os relatórios (itens e relatório, numa transação). Tudo ou nada: se algum não for encontrado ou tiver itens de
 * empresas não liberadas ao usuário, nenhum é excluído. Devolve os relatórios excluídos (o "antes" da auditoria).
 */
async function excluir(ids, acesso = {}) {
	const lista = listaIds(ids);
	if (!lista.length) throw new ErroRepasse('invalido', 'Selecione ao menos um relatório.');
	const antes = [];
	const problemas = [];
	for (const id of lista) {
		try {
			const s = await situacaoParaLog(id, acesso);
			const fora = await itensForaDasLiberadas(id, acesso);
			if (fora.length) problemas.push({ id, motivo: `tem itens de empresas não liberadas para você (${fora.join(', ')})` });
			else antes.push(s);
		} catch (erro) {
			if (!(erro instanceof ErroRepasse)) throw erro;
			problemas.push({ id, motivo: 'não encontrado (pode ter sido excluído ou ser de uma empresa não liberada para você)' });
		}
	}
	if (problemas.length) {
		const naoAchados = problemas.every((x) => x.motivo.startsWith('não encontrado'));
		throw new ErroRepasse(naoAchados && lista.length === 1 ? 'nao_encontrado' : 'bloqueado',
			`Nenhum relatório foi excluído. ${problemas.map((x) => `Relatório ${x.id}: ${x.motivo}.`).join(' ')}`, { relatorios: problemas });
	}
	await principal.transaction(async (transaction) => {
		await executar(`DELETE FROM repasse_personalizado WHERE ID_ORDEM IN (${lista.join(',')})`, {}, { transaction });
		await executar(`DELETE FROM ordem_repasse_personalizado WHERE ID_ORDEM IN (${lista.join(',')})`, {}, { transaction });
	});
	return antes;
}

/** Texto do relatório para a auditoria e as mensagens. */
const descrever = (r) => `${r.proprietario ? r.proprietario_nome : 'Todos os proprietários'} · ${r.periodo_texto}`;

module.exports = {
	ErroRepasse, listar, lerOuFalhar, resumo, itens, relatorio, opcoes, ordensRepasse, apurar, excluir, calcular, validar, descrever, br,
	nomeTipo, TIPOS,
	_interno: { condicao, ordenacao, normalizar, condicaoRelatorio, condicaoItens, somarPar, dataReferencia, listaImoveis, duplicado, totaisDosItens, somaTributos },
};
