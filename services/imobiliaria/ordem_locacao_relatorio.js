const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filtros = require('../../controllers/imobiliaria/ordem_locacao_filtros');
const ordens = require('./ordem_locacao');

/*
 * Imobiliária > Ordens de faturamento > Aluguéis > Mais ações > Movimento das locações (PDF): o relatório
 * relatorioMvtoOrdemLocacoes.fr3 (V.41) do SAX desktop, que a consulta das ordens imprime (u_consultaordenslocacoes.pas,
 * btnImprimirClick, permissão 455.05). Regras, sem HTTP; o PDF é montado pelo front.
 *
 * Opções da janela do desktop: ordem de impressão (imóvel, razão social do locatário, fantasia do locatário ou
 * proprietário), subtotal por proprietário, histórico de observação, taxa administrativa, só o 13º, só as locações que
 * tiveram imposto de renda, e o filtro de um locatário, um proprietário ou um imóvel.
 *
 * Valores de cada lançamento, como o script do relatório:
 *   - parcela (P): bruto = aluguel, desconto, valor = bruto − desconto; soma em "Locação" o valor do lançamento;
 *   - faturamento de loja (FT): valor = base de cálculo do IR;
 *   - imposto de renda (IR): soma em "I.R.";
 *   - taxa de administração (X): soma em "Taxa"; a linha só aparece com "Exibir taxa" e valor maior que zero;
 *   - os demais (extras, faturamento de loja, 13º, outros): "Outros", somando o crédito e subtraindo o débito.
 * Grupos: o da ordem de impressão (com os totais), dentro dele o proprietário (subtotal opcional) e a locação (com o
 * 13º separado), com o texto "locatário / proprietário / imóveis" do desktop.
 *
 * Defeitos do .fr3 até a V.40, corrigidos aqui e no desktop a partir da V.41:
 *   - o título gerado era buscado depois de imprimir a linha, e cada linha mostrava o título da linha anterior;
 *   - a consulta usava DISTINCT sobre os campos do lançamento, juntando dois lançamentos iguais da mesma locação;
 *   - "Total de locações" contava os grupos da ordem de impressão (imóveis, locatários...), não as locações;
 *   - "Qtde títulos gerados" contava o mesmo título várias vezes; aqui são os títulos distintos.
 * Diferenças que continuam em relação ao desktop:
 *   - sem o código do título no lançamento, o desktop procura pelo nome do locatário no histórico; aqui vale só a
 *     ligação do título com a ordem (locacao_ct_receb);
 *   - com mais de um título na mesma linha, o desktop mostra só o último; aqui aparecem todos.
 * Os títulos só aparecem para quem pode consultar o contas a receber (102.01), como a janela "Títulos gerados".
 */

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const publico = filtros.publico;
const financeiro = filtros.financeiro;
const dataSql = filtros.dataSql;
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const txt = (v) => String(v ?? '').trim();
const int = (v) => parseInt(v, 10) || 0;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

const ORDENS_IMPRESSAO = {
	imovel: 'Imóvel',
	locatario: 'Razão social do locatário',
	fantasia: 'Fantasia do locatário',
	proprietario: 'Proprietário',
};
const TIPOS = { P: 'Parcela', F: 'Fatur. loja', FT: 'Fatur. loja', EX: 'Extra', E: 'Extra', D: '13º', O: 'Outro', X: 'Taxa adm.', IR: 'Imposto de renda', R: 'Res sperata' };
// Lançamentos que geram título no contas a receber (os que o desktop procura o título; o faturamento de loja F entrou
// na V.41 do .fr3)
const COM_TITULO = new Set(['P', 'F', 'FT', 'EX', 'R']);

/** Opções escolhidas na janela, só as válidas. */
function lerOpcoes(q = {}) {
	const sn = (v) => ['S', 's', '1', 'true', true].includes(v);
	return {
		ordem: ORDENS_IMPRESSAO[q.ordem] ? q.ordem : 'imovel',
		subtotal_proprietario: sn(q.subtotal_proprietario),
		observacao: sn(q.observacao),
		taxa: sn(q.taxa),
		decimo: sn(q.decimo),
		irrf: sn(q.irrf),
		locatario: int(q.locatario),
		proprietario: int(q.proprietario),
		imovel: int(q.imovel),
	};
}

/** Locatários, proprietários e imóveis da ordem (filtros da janela, como os combos do desktop). */
async function opcoes(id, filtroFilial = '') {
	const ordem = await ordens.lerOuFalhar(ordens.codigoReal(id), filtroFilial);
	const repl = { o: ordem.numero || ordens.codigoReal(id), filial: ordem.filial };
	const [locatarios, proprietarios, imoveis] = await Promise.all([
		consultar(`SELECT DISTINCT A.LIG_ID_LOCATARIO codigo, TRIM(C.NOME) nome, TRIM(C.APELIDO) fantasia
			FROM mvto_locacoes M JOIN locacoes A ON A.ID_LOCACAO = M.LIG_ID_LOCACAO LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = A.LIG_ID_LOCATARIO
			WHERE M.LIG_ID_ORDEM = :o AND A.LIG_ID_FILIAL = :filial ORDER BY C.NOME`, repl),
		consultar(`SELECT DISTINCT M.LIG_ID_PROPRIETARIO codigo, TRIM(F.RAZAO_SOCIAL) nome, TRIM(F.NOME_FANTASIA) fantasia
			FROM mvto_locacoes M JOIN locacoes A ON A.ID_LOCACAO = M.LIG_ID_LOCACAO LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
			WHERE M.LIG_ID_ORDEM = :o AND A.LIG_ID_FILIAL = :filial ORDER BY F.RAZAO_SOCIAL`, repl),
		consultar(`SELECT DISTINCT M.LIG_ID_IMOVEL codigo, M.TIPO_IMOVEL tipo, TRIM(IF(M.TIPO_IMOVEL = 'S', S.IDENTIFICACAO, B.NUMERO)) nome
			FROM mvto_locacoes M JOIN locacoes A ON A.ID_LOCACAO = M.LIG_ID_LOCACAO
			LEFT JOIN boxes B ON B.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
			LEFT JOIN box_subbox S ON S.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
			WHERE M.LIG_ID_ORDEM = :o AND A.LIG_ID_FILIAL = :filial ORDER BY nome`, repl),
	]);
	const item = (r) => ({ codigo: int(r.codigo), nome: txt(r.nome), fantasia: txt(r.fantasia) });
	return {
		ordens_impressao: Object.entries(ORDENS_IMPRESSAO).map(([valor, texto]) => ({ valor, texto })),
		locatarios: locatarios.filter((r) => int(r.codigo)).map(item),
		proprietarios: proprietarios.filter((r) => int(r.codigo)).map(item),
		imoveis: imoveis.filter((r) => int(r.codigo)).map((r) => ({ ...item(r), sub_box: r.tipo === 'S' })),
	};
}

const ORDER_BY = {
	imovel: 'M.IMOVEIS_AGRUPADOS, F.RAZAO_SOCIAL, M.LIG_ID_LOCACAO, M.DECIMO, M.LIG_ID_SERVICO, M.PARCELA, M.ID_CONTROLE',
	locatario: 'C.NOME, imovel_nome, F.RAZAO_SOCIAL, M.LIG_ID_LOCACAO, M.DECIMO, M.LIG_ID_SERVICO, M.PARCELA, M.ID_CONTROLE',
	fantasia: 'C.APELIDO, imovel_nome, F.RAZAO_SOCIAL, M.LIG_ID_LOCACAO, M.DECIMO, M.LIG_ID_SERVICO, M.PARCELA, M.ID_CONTROLE',
	proprietario: 'F.RAZAO_SOCIAL, imovel_nome, C.NOME, M.LIG_ID_LOCACAO, M.DECIMO, M.LIG_ID_SERVICO, M.PARCELA, M.ID_CONTROLE',
};

/** Valores do lançamento para o relatório (colunas e o que soma em cada total). */
function valores(m) {
	const tipo = txt(m.tipo);
	const valor = centavos(m.valor);
	const r = { bruto: 0, desconto: 0, liquido: valor, locacao: 0, outros: 0, ir: 0, taxa: 0 };
	if (tipo === 'FT') r.liquido = centavos(m.base_ir);
	if (tipo === 'IR') r.ir = valor;
	else if (tipo === 'X') r.taxa = valor;
	else if (tipo === 'P') {
		r.locacao = valor;
		r.bruto = centavos(m.valor_aluguel);
		r.desconto = centavos(m.valor_desconto);
		r.liquido = centavos(r.bruto - r.desconto);
	} else {
		r.outros = txt(m.deb_cre) === 'D' ? -valor : valor;
	}
	return r;
}

const zerados = () => ({ bruto: 0, desconto: 0, locacao: 0, outros: 0, ir: 0, taxa: 0 });
function somar(total, v) {
	for (const k of Object.keys(total)) total[k] = centavos(total[k] + (v[k] || 0));
}

/**
 * Relatório da ordem: cabeçalho da ordem, os grupos (com proprietários, locações e lançamentos), os totais e a descrição
 * dos filtros. `verTitulos`: mostra o título gerado de cada lançamento (102.01).
 */
async function movimento(id, q, { filtroFilial = '', verTitulos = false } = {}) {
	const ordem = await ordens.lerOuFalhar(ordens.codigoReal(id), filtroFilial);
	const codigo = ordem.numero || ordens.codigoReal(id);
	const op = lerOpcoes(q);
	const where = ['M.LIG_ID_ORDEM = :o', 'A.LIG_ID_FILIAL = :filial'];
	const repl = { o: codigo, filial: ordem.filial };
	if (op.decimo) where.push("M.DECIMO = 'S'");
	if (op.irrf) where.push("EXISTS (SELECT 1 FROM mvto_locacoes Y WHERE Y.TIPO_LANCAMENTO = 'IR' AND Y.LIG_ID_LOCACAO = M.LIG_ID_LOCACAO AND Y.LIG_ID_ORDEM = M.LIG_ID_ORDEM)");
	if (op.locatario) { where.push('A.LIG_ID_LOCATARIO = :locatario'); repl.locatario = op.locatario; }
	if (op.proprietario) { where.push('M.LIG_ID_PROPRIETARIO = :proprietario'); repl.proprietario = op.proprietario; }
	// Imóvel: as locações da ordem que têm o imóvel (o desktop procurava o nome do imóvel no texto dos imóveis agrupados)
	if (op.imovel) {
		where.push('M.LIG_ID_LOCACAO IN (SELECT Z.LIG_ID_LOCACAO FROM mvto_locacoes Z WHERE Z.LIG_ID_ORDEM = :o AND Z.LIG_ID_IMOVEL = :imovel)');
		repl.imovel = op.imovel;
	}
	const linhas = await consultar(`SELECT M.ID_CONTROLE id, M.LIG_ID_PROPRIETARIO proprietario, A.LIG_ID_LOCATARIO locatario, M.LIG_ID_IMOVEL imovel,
		M.LIG_ID_LOCACAO locacao, COALESCE(M.LIG_CODIGO_CT_RECEB, 0) titulo, ${dataSql('A.DATA_VIGENCIA_INICIAL')} vigencia_inicial,
		${dataSql('A.DATA_VIGENCIA_FINAL')} vigencia_final, M.TIPO_IMOVEL tipo_imovel, M.LIG_ID_SERVICO servico, TRIM(M.IMOVEIS_AGRUPADOS) imoveis_agrupados,
		M.VALOR valor, M.PARCELA parcela, M.VALOR_ALUGUEL valor_aluguel, M.VALOR_DESCONTO valor_desconto, M.BASE_CALCULO_IR base_ir,
		M.DEB_CRE deb_cre, TRIM(M.OBSERVACAO) observacao, IF(M.DECIMO = 'S', 'S', 'N') decimo, ${dataSql('M.VENCIMENTO')} vencimento,
		TRIM(M.TIPO_LANCAMENTO) tipo, IF(M.REPASSAR = 'S', 'S', 'N') repassar,
		TRIM(IF(M.TIPO_IMOVEL = 'S', S.IDENTIFICACAO, B.NUMERO)) imovel_nome, TRIM(D.APLICACAO) servico_nome,
		TRIM(C.APELIDO) locatario_fantasia, TRIM(C.NOME) locatario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.RAZAO_SOCIAL) proprietario_nome
		FROM mvto_locacoes M
		JOIN locacoes A ON A.ID_LOCACAO = M.LIG_ID_LOCACAO
		LEFT JOIN boxes B ON B.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
		LEFT JOIN box_subbox S ON S.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
		LEFT JOIN ${publico()}.cad_serv D ON D.CODIGO = M.LIG_ID_SERVICO
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = A.LIG_ID_LOCATARIO
		LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
		WHERE ${where.join(' AND ')} ORDER BY ${ORDER_BY[op.ordem]}`, repl);

	// Títulos gerados: o do lançamento ou, sem ele, os ligados à ordem pelo proprietário, locação, imóvel e 13º
	const porChave = new Map();
	const porCodigo = new Map();
	if (verTitulos && linhas.length) {
		const ligados = await consultar(`SELECT DISTINCT a.LIG_ID_PROPRIETARIO proprietario, m.LIG_ID_LOCACAO locacao, m.LIG_ID_IMOVEL imovel,
			IF(a.DECIMO = 'S', 'S', 'N') decimo, r.CODIGO codigo, TRIM(r.DOCUMENTO) documento
			FROM locacao_ct_receb a LEFT JOIN mvto_locacoes m ON m.ID_CONTROLE = a.LIG_ID_MVTO_LOCA
			JOIN ${financeiro()}.ct_receb r ON r.CODIGO = a.LIG_CODIGO_CT_RECEB
			WHERE a.LIG_ID_ORDEM_LOCACAO = :o ORDER BY r.CODIGO`, { o: codigo });
		for (const t of ligados) {
			const chave = `${int(t.proprietario)}|${int(t.locacao)}|${int(t.imovel)}|${t.decimo}`;
			if (!porChave.has(chave)) porChave.set(chave, []);
			if (!porChave.get(chave).some((x) => x.codigo === int(t.codigo))) porChave.get(chave).push({ codigo: int(t.codigo), documento: txt(t.documento) });
			porCodigo.set(int(t.codigo), txt(t.documento));
		}
		const faltam = [...new Set(linhas.map((m) => int(m.titulo)).filter((c) => c > 0 && !porCodigo.has(c)))];
		if (faltam.length) {
			const diretos = await consultar(`SELECT CODIGO codigo, TRIM(DOCUMENTO) documento FROM ${financeiro()}.ct_receb WHERE CODIGO IN (:faltam)`, { faltam });
			for (const t of diretos) porCodigo.set(int(t.codigo), txt(t.documento));
		}
	}
	const titulosDo = (m) => {
		if (!verTitulos || !COM_TITULO.has(txt(m.tipo))) return [];
		if (int(m.titulo) > 0) return porCodigo.has(int(m.titulo)) ? [{ codigo: int(m.titulo), documento: porCodigo.get(int(m.titulo)) }] : [];
		return porChave.get(`${int(m.proprietario)}|${int(m.locacao)}|${int(m.imovel)}|${m.decimo}`) || [];
	};

	// Imóveis da locação de cada proprietário (sócio do box), como o detalhe da ordem por imóvel no desktop
	const locacoes = [...new Set(linhas.map((m) => int(m.locacao)))];
	const boxesDoProp = new Map();
	if (op.ordem === 'imovel' && locacoes.length) {
		const socios = await consultar(`SELECT li.LIG_ID_LOCACAO locacao, bs.LIG_CODIGO_SOCIO socio, TRIM(bo.NUMERO) nome
			FROM locacao_imoveis li JOIN box_socios bs ON bs.LIG_ID_BOX = li.LIG_ID_IMOVEL LEFT JOIN boxes bo ON bo.ID_BOX = li.LIG_ID_IMOVEL
			WHERE li.LIG_ID_LOCACAO IN (:locacoes) ORDER BY bo.NUMERO`, { locacoes });
		for (const s of socios) {
			const chave = `${int(s.locacao)}|${int(s.socio)}`;
			if (!boxesDoProp.has(chave)) boxesDoProp.set(chave, []);
			if (s.nome && !boxesDoProp.get(chave).includes(s.nome)) boxesDoProp.get(chave).push(s.nome);
		}
	}

	const vigencia = (m) => [br(m.vigencia_inicial), br(m.vigencia_final)].filter(Boolean).join(' a ');
	const nomeLocatario = (m) => txt(m.locatario_nome) || txt(m.locatario_fantasia) || `Cliente ${int(m.locatario)}`;
	const nomeProprietario = (m) => txt(m.proprietario_nome) || txt(m.proprietario_fantasia) || `Fornecedor ${int(m.proprietario)}`;
	const imoveisTexto = (m) => txt(m.imoveis_agrupados) || txt(m.imovel_nome) || `Imóvel ${int(m.imovel)}`;
	const GRUPO = {
		imovel: (m) => ({ chave: imoveisTexto(m), titulo: imoveisTexto(m), subtitulo: `${nomeLocatario(m)}${vigencia(m) ? ` · vigência ${vigencia(m)}` : ''}` }),
		locatario: (m) => ({ chave: `L${int(m.locatario)}`, titulo: `Locatário: ${nomeLocatario(m)} / cód. ${int(m.locatario)}`, subtitulo: `${txt(m.locatario_fantasia)}${vigencia(m) ? ` · vigência ${vigencia(m)}` : ''}` }),
		fantasia: (m) => ({ chave: `L${int(m.locatario)}`, titulo: `${txt(m.locatario_fantasia) || nomeLocatario(m)} / cód. ${int(m.locatario)}`, subtitulo: `Locatário: ${nomeLocatario(m)}${vigencia(m) ? ` · vigência ${vigencia(m)}` : ''}` }),
		proprietario: (m) => ({ chave: `P${int(m.proprietario)}`, titulo: `Proprietário: ${nomeProprietario(m)} / cód. ${int(m.proprietario)}`, subtitulo: '' }),
	};
	const DETALHE = {
		imovel: (m) => {
			const boxes = boxesDoProp.get(`${int(m.locacao)}|${int(m.proprietario)}`);
			return `${txt(m.locatario_fantasia) || nomeLocatario(m)} / ${nomeProprietario(m)} / ${boxes && boxes.length ? boxes.join(', ') : txt(m.imovel_nome)}`;
		},
		locatario: (m) => `${imoveisTexto(m)} / ${nomeProprietario(m)}`,
		fantasia: (m) => `${imoveisTexto(m)} / ${nomeProprietario(m)}`,
		proprietario: (m) => `${imoveisTexto(m)} / ${txt(m.locatario_fantasia) || nomeLocatario(m)}`,
	};

	const grupos = [];
	const geral = zerados();
	const titulosDistintos = new Set();
	for (const m of linhas) {
		const g = GRUPO[op.ordem](m);
		let grupo = grupos[grupos.length - 1];
		if (!grupo || grupo.chave !== g.chave) {
			grupo = { ...g, proprietarios: [], totais: zerados() };
			grupos.push(grupo);
		}
		let prop = grupo.proprietarios[grupo.proprietarios.length - 1];
		if (!prop || prop.codigo !== int(m.proprietario)) {
			prop = { codigo: int(m.proprietario), nome: nomeProprietario(m), locacoes: [], totais: zerados() };
			grupo.proprietarios.push(prop);
		}
		const chaveLocacao = `${int(m.locacao)}${m.decimo}`;
		let loc = prop.locacoes[prop.locacoes.length - 1];
		if (!loc || loc.chave !== chaveLocacao) {
			loc = { chave: chaveLocacao, locacao: int(m.locacao), decimo: m.decimo, detalhe: DETALHE[op.ordem](m), linhas: [] };
			prop.locacoes.push(loc);
		}
		const v = valores(m);
		somar(grupo.totais, v);
		somar(prop.totais, v);
		somar(geral, v);
		// Taxa de administração: entra nos totais, mas a linha só aparece com "Exibir taxa" e valor maior que zero
		if (txt(m.tipo) === 'X' && !(op.taxa && v.taxa > 0)) continue;
		const titulos = titulosDo(m);
		titulos.forEach((t) => titulosDistintos.add(t.codigo));
		loc.linhas.push({
			id: int(m.id), tipo: txt(m.tipo), tipo_nome: TIPOS[txt(m.tipo)] || txt(m.tipo),
			servico: int(m.servico), servico_nome: `${int(m.servico)}-${txt(m.servico_nome)}${m.decimo === 'S' ? ' DOBRADO' : ''}`,
			deb_cre: ['D', 'C'].includes(txt(m.deb_cre)) ? txt(m.deb_cre) : '', parcela: int(m.parcela), vencimento: m.vencimento,
			bruto: txt(m.tipo) === 'P' ? v.bruto : null, desconto: txt(m.tipo) === 'P' ? v.desconto : null, valor: v.liquido,
			repassar: m.repassar, observacao: op.observacao ? txt(m.observacao) : '', titulos,
		});
	}
	// Locações sem nenhuma linha visível (só taxa escondida) saem do relatório, mas os valores ficam nos totais
	for (const g of grupos) for (const p of g.proprietarios) p.locacoes = p.locacoes.filter((l) => l.linhas.length);

	const partes = [`Ordem de impressão: ${ORDENS_IMPRESSAO[op.ordem]}`];
	if (op.decimo) partes.push('só o 13º');
	if (op.irrf) partes.push('só as locações com imposto de renda');
	const [loc1] = op.locatario ? linhas.filter((m) => int(m.locatario) === op.locatario) : [];
	if (op.locatario) partes.push(`Locatário: ${op.locatario}${loc1 ? ` - ${nomeLocatario(loc1)}` : ''}`);
	const [prop1] = op.proprietario ? linhas.filter((m) => int(m.proprietario) === op.proprietario) : [];
	if (op.proprietario) partes.push(`Proprietário: ${op.proprietario}${prop1 ? ` - ${nomeProprietario(prop1)}` : ''}`);
	if (op.imovel) {
		const [im] = await consultar('SELECT TRIM(NUMERO) nome FROM boxes WHERE ID_BOX = :i', { i: op.imovel });
		partes.push(`Imóvel: ${(im && im.nome) || op.imovel}`);
	}
	if (op.taxa) partes.push('com a taxa de administração');
	if (op.observacao) partes.push('com o histórico de observação');
	if (!verTitulos) partes.push('títulos gerados ocultos (sem permissão de consultar o contas a receber)');

	return {
		ordem: {
			codigo: ordem.codigo, numero: codigo, descricao: ordem.descricao || '', situacao: ordem.situacao, situacao_nome: ordem.situacao_nome,
			filial: ordem.filial, empresa_nome: ordem.empresa_nome, data_refer_fatur: ordem.data_refer_fatur, total_valor: centavos(ordem.total_valor),
			vencimento_inicial: ordem.vencimento_inicial, vencimento_final: ordem.vencimento_final,
			considerar_extras: ordem.considerar_extras, considerar_faturloja: ordem.considerar_faturloja,
			plano_financeiro: ordem.plano_financeiro, plano_nome: ordem.plano_nome || '',
		},
		opcoes: op,
		grupos,
		totais: geral,
		qtd_locacoes: locacoes.length,
		qtd_lancamentos: linhas.length,
		qtd_titulos: verTitulos ? titulosDistintos.size : null,
		ver_titulos: verTitulos,
		filtros_texto: partes.join(' · '),
	};
}

module.exports = { movimento, opcoes, lerOpcoes, valores, ORDENS_IMPRESSAO };
