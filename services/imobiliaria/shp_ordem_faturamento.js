const principal = require('../../databases/sq_principal');
const ordens = require('./shp_ordem_fatur');
const calc = require('./shp_ordem_calculo');
const { numeroDaSerie, ErroNumeracao } = require('../financeiro/nota_nucleo');
const { caixaAberto, apagarNotas } = require('./ordem_repasse_acoes');
const { registrados } = require('../financeiro/cobranca_bancaria/exclusao');
const travaFiscal = require('../contabil/fechamento_fiscal/trava_documentos');

/*
 * Shopping > Ordens de faturamento: definitivo e estorno da ordem, e faturamento e estorno do extra individual (SAX desktop:
 * SHOPPING/FuncoesShopping.pas FaturamentoDefinitivo e FaturarBox, e o "Estornar Ordem" da consulta), sem HTTP.
 *   - definitivo: uma nota de serviço e um título por locação que agrupa, por box das demais locações e por proprietário dos
 *     boxes sem locação. Tudo ou nada, com a ordem e a série travadas; só com a prévia igual ao cálculo de agora, sem
 *     pendência e sem centavos sobrando;
 *   - a nota leva só os itens dos seus boxes (o desktop repetia os de todos os boxes da locação) e o crédito vira desconto do item;
 *   - impostos como no desktop: ISS, INSS e IRRF, só com a transação tributada; o IRRF é retido (sai do total e do título);
 *   - estorno: apaga notas, títulos e prévia e solta os extras; barrado com título recebido, agrupado, descontado, com boleto
 *     registrado ou em remessa, ou nota transmitida. O número da série não volta;
 *   - extra individual (tipo M): os escolhidos de um box e de uma empresa viram uma nota do locatário (ou do proprietário
 *     principal, no box sem locação), com a data de hoje. O estorno reabre todos os extras da nota.
 */

const { ErroOrdem, TIPOS, codigoReal, descrever, br, fmt } = ordens;
const { consultar, executar, inserir, inserirVarias, PUB, FIN, int, txt, hoje, dataIso, invalido, travarOrdem, notasDaOrdem, apagarPrevia, linhasGravadas, conferirPrevia, preencherCfop, listaCfop, clientes, empresaDaNota, buscadorCfop, problemasDaNota, boxesDaOrdem } = ordens.base;

const mesFechado = (m) => new ErroOrdem('em_uso', m);
const pad = (n, casas) => String(n).padStart(casas, '0');
const competencia = (data) => `${data.slice(5, 7)}/${data.slice(0, 4)}`;
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
const hora = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });

/** O que não muda de uma nota para outra: empresa, transação, série, parâmetros, caixa e serviços. */
async function prepararNotas({ filial, transacao, serie, usuario, servicos }, transaction) {
	const empresa = await empresaDaNota(filial, transaction);
	const [tr] = await consultar('SELECT GERA_FINANCEIRO, TRIBUT, COALESCE(DEPART, 0) DEPART FROM transacoes WHERE CODIGO = :transacao AND FILIAL = :filial', { transacao, filial }, transaction);
	const [sr] = await consultar('SELECT TRIM(NOME) NOME, DADOS_ADICIONAIS1, DADOS_ADICIONAIS2, DADOS_ADICIONAIS3, DADOS_ADICIONAIS4, DADOS_ADICIONAIS5 FROM series WHERE CODIGO = :serie', { serie }, transaction);
	const [par] = await consultar('SELECT COALESCE(INSS, 0) INSS, COALESCE(IRRF, 0) IRRF FROM parametros LIMIT 1', {}, transaction);
	const recebimento = int(empresa.REC_PADRAO);
	const [tipo] = recebimento ? await consultar(`SELECT COALESCE(ACRESCIMO, 0) ACRESCIMO FROM ${FIN()}.tip_rece WHERE CODIGO = :recebimento`, { recebimento }, transaction) : [];
	// O título exige um tipo de recebimento existente (chave estrangeira no banco)
	if (tr.GERA_FINANCEIRO === 'S' && !tipo) throw invalido([`A empresa ${filial} está sem tipo de recebimento padrão, usado nos títulos. Informe em Empresas > Parâmetros da empresa > Regras das telas > Shopping.`]);
	const lista = [...new Set(servicos)];
	const cadastro = lista.length ? await consultar(`SELECT CODIGO, TRIM(APLICACAO) APLICACAO, COALESCE(VALOR, 0) VALOR, COALESCE(CUSTO_MEDIO, 0) CUSTO_MEDIO, COALESCE(ULT_CUSTO, 0) ULT_CUSTO
		FROM ${PUB()}.cad_serv WHERE CODIGO IN (:lista)`, { lista }, transaction) : [];
	return {
		filial, transacao, serie, usuario: int(usuario), empresa, tr, sr, par, recebimento, acrescimo: Number(tipo && tipo.ACRESCIMO) || 0,
		caixa: await caixaAberto(transaction, int(usuario)), servicos: new Map(cadastro.map((s) => [int(s.CODIGO), s])),
	};
}

/**
 * Grava a nota de serviço, os itens, o título e o vendedor, e atualiza a primeira e a última compra do cliente.
 * itens: { servico, cfop, valor, desconto, total }; lancamentos: { servico, valor } com sinal (as linhas do histórico).
 * Devolve { nota, numero, titulo, documento, total }.
 */
async function gravarNota(p, { cliente, data, vencimento, plano, itens, lancamentos, observacoes, historico, boxNomes, primeiroBox }, transaction) {
	const bruto = calc.reais(itens.reduce((t, i) => t + calc.cent(i.valor), 0));
	const desconto = calc.reais(itens.reduce((t, i) => t + calc.cent(i.desconto), 0));
	const total = calc.reais(calc.cent(bruto) - calc.cent(desconto));
	const imposto = calc.impostosDaNota(total, { tributa: p.tr.TRIBUT === 'S', regime: txt(p.empresa.REGIME_TRIBUT), pessoa: txt(cliente.FIS_JUR), iss: p.empresa.ISSQN, inss: p.par.INSS, irrf: p.par.IRRF });
	await travaFiscal.exigirNovos({ filial: p.filial, serie: p.serie, data }, 'gerar a nota', mesFechado, transaction);
	const { numero } = await numeroDaSerie({ serie: p.serie, cliFor: 'C', codigoCliFor: int(cliente.CODIGO) }, { transaction });
	const dias = diasEntre(data, vencimento);
	const dados = (i) => txt(p.sr[`DADOS_ADICIONAIS${i}`]);
	const nota = await inserir(`INSERT INTO cad_nf (FILIAL, SERIE, NUMERO_NF, SIGNATURE_VALUE_NFE, X509_CERTIFICATE_NFE, TRANSACAO, ECF, CLI_FOR, PARA_CONSUMO, CODIGO_CLI_FOR, PEDIDO, BOX, CFOP,
			FORMA_PAGAMENTO, VEND1, DEPART, TOTAL_PRODUTOS, DESC_PROD, DESC_SERV, TOTAL_SERVICOS, ISSQN, INSS, IRRF, CSLL_DEST, COFINS_DEST, PIS_DEST, ADIC_FINANCEIRO, TOTAL_NF,
			VAL_PROD_MANIP, PERC_PROD_MANIP, VAL_SERV_MANIP, PERC_SERV_MANIP, FRETE, TRANSPORTADORA, DADOS1, DADOS2, DADOS3, DADOS4, DADOS5, DATA_EMISSAO, HORA_SAIDA_ENTRADA,
			DATA_SAIDA_ENTRADA, COMPETENCIA, QTDE_PARCELAS, DIAS_PRIMEIRA, INTERVALO_PARCELAS, PRAZO_MEDIO, TABELA, VEICULO, CANCELADA, OBSERVACOES, CENTRO_CUSTO, ERRO_GRAV, SIT_SEPAR, DATA_CADASTRO)
		VALUES (:filial, :serie, :numero, '', '', :transacao, 'N', 'C', :consumo, :cliente, 0, :box, :cfop, 0, :usuario, :depart, 0, 0, :desconto, :bruto, :iss, :inss, :irrf, 0, 0, 0, 0, :totalNf,
			0, 100, :total, 100, :frete, 0, :d1, :d2, :d3, :d4, :d5, :data, :hora, :data, :competencia, 1, :dias, 0, :dias, 'P', 0, 'N', :observacoes, :plano, 'N', :separacao, NOW())`, {
		filial: p.filial, serie: p.serie, numero, transacao: p.transacao, consumo: cliente.CONSUMIDOR_FINAL === 'N' ? 'N' : 'S', cliente: int(cliente.CODIGO), box: boxNomes.join(',').slice(0, 10),
		cfop: listaCfop(itens), usuario: p.usuario, depart: int(p.tr.DEPART), desconto, bruto, iss: imposto.iss, inss: imposto.inss, irrf: imposto.irrf, totalNf: imposto.total_nf, total,
		frete: txt(p.empresa.FRETE), d1: dados(1), d2: dados(2), d3: dados(3), d4: dados(4), d5: dados(5), data, hora: hora(), competencia: competencia(data), dias, observacoes, plano,
		separacao: p.empresa.SEPAR_AUTO_EXPED === 'S' ? 'I' : 'N',
	}, transaction);

	await inserirVarias('mvto_servicos', ['CHAVE_MVTO', 'ITEM', 'SERVICO', 'QUANTIDADE', 'VALOR_UNITARIO', 'VALOR_DESCONTO', 'TOTAL', 'CFOP', 'ALIQ_ISS', 'REGRA_COFINS', 'ALIQ_COFINS', 'ALIQ_PIS', 'ALIQ_CSLL',
		'DATA_MVTO', 'PRECO_TABELA', 'CUSTO_MEDIO', 'ULT_CUSTO', 'VEIO_PED', 'CANCELADA', 'CST_COFINS', 'CST_PIS'], itens.map((i, k) => {
		const s = p.servicos.get(i.servico) || {};
		return [nota, k + 1, i.servico, 1, i.valor, i.desconto, i.total, txt(i.cfop).slice(0, 5), Number(p.empresa.ISSQN) || 0, 0, 0, 0, 0, data, Number(s.VALOR) || 0, Number(s.CUSTO_MEDIO) || 0, Number(s.ULT_CUSTO) || 0, 'N', 'N', '99', '99'];
	}), transaction);

	let titulo = 0;
	const documento = `${txt(p.sr.NOME)}-${pad(numero, 9)}/01-01`;
	if (p.tr.GERA_FINANCEIRO === 'S') {
		const porServico = new Map();
		lancamentos.forEach((l) => porServico.set(l.servico, (porServico.get(l.servico) || 0) + calc.cent(l.valor)));
		const linhas = [...porServico].map(([servico, v]) => ` ${txt((p.servicos.get(servico) || {}).APLICACAO) || `Serviço ${servico}`} - R$${fmt(calc.reais(v))}`);
		// baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0, sem data de pagamento); COD_CAIXA é o caixa aberto do usuário, como o desktop
		titulo = await inserir(`INSERT INTO ${FIN()}.ct_receb (FILIAL, DOCUMENTO, CLIENTE, BOX, VALOR, ACRESCIMO, VENCIMENTO, TIPO_EQUIFAX, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, DATA_PGTO,
				TIPO_RECEBIMENTO, IMPRESSO, EM_REMESSA, PARCIAL, VENDEDOR, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, NUM_BLOQUETO, DATA_DESCONTO, CONTA_DESCONTO, SITUACAO, INADIMPLENCIA,
				CARTORIO, CAUCAO, AGRUP_ORIGEM, COD_CAIXA, OBS_PERDIDO, COMPETENCIA, AGRUP_DESTINO)
			VALUES (:filial, :documento, :cliente, :box, :valor, :acrescimo, :vencimento, :equifax, :historico, :plano, :serie, :depart, 0, 0, :recebimento, 'N', 'N', 'N', :usuario, :data, 0, 0, :nota, 1,
				'', 0, 0, '', 0, 0, 0, 0, :caixa, '', :competencia, 0)`, {
			filial: p.filial, documento, cliente: int(cliente.CODIGO), box: primeiroBox, valor: imposto.total_nf, acrescimo: cliente.COBRAR_ACRESC === 'S' ? p.acrescimo : 0, vencimento,
			equifax: txt(p.empresa.TIPO_EQUIFAX) || '0', historico: [historico, ...linhas].join('\r'), plano, serie: p.serie, depart: int(p.tr.DEPART), recebimento: p.recebimento, usuario: p.usuario, data, nota,
			caixa: p.caixa, competencia: competencia(data),
		}, transaction);
	}
	await executar("INSERT INTO vend_nf (COD_NF, VENDEDOR, SEQ, BASE_PROD, COMIS_PROD, BASE_SERV, COMIS_SERV, COMISSIONADO) VALUES (:nota, :usuario, 1, 0, 0, 0, 0, 'N')", { nota, usuario: p.usuario }, transaction);
	await executar(`UPDATE ${PUB()}.cad_clie SET VALOR_PRIM_COMPRA = IF(PRIMEIRA_COMPRA IS NULL OR PRIMEIRA_COMPRA <= '1899-12-30', :valor, VALOR_PRIM_COMPRA),
		PRIMEIRA_COMPRA = IF(PRIMEIRA_COMPRA IS NULL OR PRIMEIRA_COMPRA <= '1899-12-30', :data, PRIMEIRA_COMPRA), ULTIMA_COMPRA = :data, VALOR_ULT_COMPRA = :valor WHERE CODIGO = :cliente`,
	{ valor: imposto.total_nf, data, cliente: int(cliente.CODIGO) }, transaction);
	return { nota, numero, titulo, documento: titulo ? documento : '', total: imposto.total_nf };
}

/** Avisos que não impedem o faturamento. */
function avisosDaNota(p) {
	if (p.tr.GERA_FINANCEIRO !== 'S') return ['A transação não gera financeiro: as notas foram gravadas sem título no contas a receber.'];
	return [];
}

/** Fatura a ordem (definitivo). Devolve { antes, depois, notas, avisos }. */
async function faturar(id, { filtroFilial = '', usuario = 0 } = {}) {
	const codigo = codigoReal(id);
	const r = await principal.transaction(async (transaction) => {
		const ordem = await travarOrdem(codigo, filtroFilial, transaction);
		if (ordem.definitivo === 'S') throw new ErroOrdem('em_uso', `A ordem ${codigo} já foi faturada.`);
		if ((await notasDaOrdem(codigo, transaction)).length) throw new ErroOrdem('em_uso', `A ordem ${codigo} já tem notas ligadas a ela. Estorne a ordem antes de faturar de novo.`);
		const gravadas = await linhasGravadas(ordem, transaction);
		if (!gravadas.length) throw new ErroOrdem('invalido', 'Gere a prévia antes de faturar a ordem.');
		const daNota = await problemasDaNota({ filial: ordem.filial, transacao: ordem.transacao, serie: ordem.serie, plano: ordem.plano_financeiro }, transaction);
		if (daNota.length) throw invalido(daNota);
		const conferencia = await conferirPrevia(ordem, gravadas, transaction, true);
		if (conferencia.desatualizada) throw new ErroOrdem('em_uso', 'As locações, os extras ou os boxes mudaram depois da prévia. Gere a prévia de novo e confira antes de faturar.', { desatualizada: true });
		if (conferencia.pendencias.length) throw new ErroOrdem('invalido', `A ordem não foi faturada. ${conferencia.pendencias.slice(0, 10).join(' ')}${conferencia.pendencias.length > 10 ? ` E mais ${conferencia.pendencias.length - 10}.` : ''}`, { erros: conferencia.pendencias });

		const { linhas, extras } = conferencia.calculo;
		const cadastro = await preencherCfop(linhas, ordem, transaction);
		const p = await prepararNotas({ filial: ordem.filial, transacao: ordem.transacao, serie: ordem.serie, usuario, servicos: linhas.flatMap((l) => l.itens.map((i) => i.servico)) }, transaction);
		const geradas = [];
		for (const n of calc.montarNotas(linhas)) {
			const historico = `${ordem.descricao}, Imóvel: ${n.box_nomes.join(',')}`;
			try {
				geradas.push({ ...n, ...await gravarNota(p, {
					cliente: cadastro.get(n.cliente), data: ordem.data_fatur, vencimento: ordem.vencimento, plano: ordem.plano_financeiro, itens: n.itens, lancamentos: n.linhas.flatMap((l) => l.itens),
					observacoes: historico, historico, boxNomes: n.box_nomes, primeiroBox: n.boxes[0],
				}, transaction) });
			} catch (erro) {
				// Uma nota com problema desfaz a ordem inteira: diz qual foi
				if (erro instanceof ErroNumeracao) throw new ErroOrdem(erro.status === 409 ? 'em_uso' : 'invalido', `A ordem não foi faturada. ${n.box_nomes.join(', ')}: ${erro.message}`);
				console.error(`Ordem do Shopping ${codigo}: erro na nota de ${n.box_nomes.join(', ')}:`, erro);
				throw new ErroOrdem('invalido', `A ordem não foi faturada: erro ao gravar a nota de ${n.box_nomes.join(', ')}. Nada foi gravado.`);
			}
		}

		await inserirVarias('shp_fatur_ordem', ['ID_ORDEM', 'ID_FATUR', 'ID_LOCACAO'], geradas.map((n) => [codigo, n.nota, n.locacao]), transaction);
		await inserirVarias('shp_fatur_box', ['ID_FATUR', 'ID_CODIGO_IMOVEL', 'TIPO_IMOVEL', 'ID_CT_RECEB'], geradas.flatMap((n) => n.boxes.map((b) => [n.nota, b, 'B', n.titulo])), transaction);
		const comTitulo = geradas.filter((n) => n.titulo);
		if (comTitulo.length) {
			await inserirVarias('shp_box_ct_receb', ['ID_CODIGO_IMOVEL', 'TIPO_IMOVEL', 'ID_CT_RECEB', 'LIG_ID_ORDEM', 'LIG_ID_LOCATARIO', 'LIG_ID_PROPRIETARIO'],
				comTitulo.flatMap((n) => n.boxes.map((b) => [b, 'B', n.titulo, codigo, n.locatario, n.socio])), transaction);
		}
		await executar('DELETE FROM shp_previa_finalizado WHERE ID_ORDEM = :codigo', { codigo }, transaction);
		for (const n of geradas) {
			const finalizado = await inserir(`INSERT INTO shp_previa_finalizado (ID_ORDEM, ID_LOCACAO, ID_LOCATARIO, ID_SOCIO_PRINC, QUOTA_SOCIO, VALOR_CALCULADO, VALOR_EXTRA, AGRUPADO, DEFINITIVO, CFOP, DATA_CADASTRO)
				VALUES (:codigo, :locacao, :locatario, :socio, :quota, :calculado, :extra, :agrupado, 'S', :cfop, :hoje)`,
			{ codigo, locacao: n.locacao, locatario: n.locatario, socio: n.socio, quota: n.quota, calculado: n.calculado, extra: n.extra, agrupado: n.agrupada ? 'S' : 'N', cfop: listaCfop(n.itens), hoje: hoje() }, transaction);
			await executar(`UPDATE shp_previa_fatur SET LIG_ID_FINALIZADO = :finalizado WHERE ID_ORDEM = :codigo AND ID_LOCACAO = :locacao AND ID_SOCIO_PRINC = :socio AND ID_CODIGO_IMOVEL IN (:boxes)`,
				{ finalizado, codigo, locacao: n.locacao, socio: n.socio, boxes: n.boxes }, transaction);
			await executar('UPDATE shp_previa_mvto_servicos SET ID_FATUR = :nota WHERE ID_ORDEM = :codigo AND ID_CLIENTE = :cliente AND ID_CODIGO_IMOVEL IN (:boxes) AND COALESCE(ID_FATUR, 0) = 0',
				{ nota: n.nota, codigo, cliente: n.cliente, boxes: n.boxes }, transaction);
			// O extra dividido entre proprietários fica na nota do primeiro, como no desktop
			if (extras.length) await executar('UPDATE shp_extras SET ID_FATUR = :nota WHERE ID IN (:extras) AND LIG_ID_IMOVEL IN (:boxes) AND ID_FATUR <= 0', { nota: n.nota, extras, boxes: n.boxes }, transaction);
		}
		await executar("UPDATE shp_ordens_fatur SET DEFINITIVO = 'S' WHERE CODIGO = :codigo", { codigo }, transaction);
		return { antes: ordem, avisos: [...conferencia.avisos, ...avisosDaNota(p)], notas: geradas.map((n) => ({ codigo: n.nota, numero: n.numero, titulo: n.titulo, documento: n.documento, total: n.total, boxes: n.box_nomes })) };
	});
	return { ...r, depois: await ordens.ler(codigo) };
}

// ---------------------------------------------------------------- estorno

/** Por que as notas e os títulos não podem ser desfeitos (lista vazia = podem). */
async function impedimentos(notas, titulos, transaction) {
	const lista = [];
	if (notas.length) {
		const transmitidas = await consultar(`SELECT NUMERO_NF numero FROM cad_nf WHERE CODIGO IN (:notas) AND (COALESCE(CHAVE_NFE, '') <> '' OR COALESCE(NUMERO_NFSE, 0) > 0 OR SITUACAO_NFSE IN ('A', 'T', 'P')) ORDER BY NUMERO_NF`, { notas }, transaction);
		transmitidas.forEach((n) => lista.push(`Nota ${n.numero}: já transmitida.`));
	}
	if (titulos.length) {
		const linhas = await consultar(`SELECT CODIGO codigo, TRIM(DOCUMENTO) documento, VALOR_PAGO pago, IF(DATA_PGTO > '1900-01-01', 'S', 'N') baixado, AGRUP_DESTINO destino, EM_REMESSA remessa, CONTA_DESCONTO desconto
			FROM ${FIN()}.ct_receb WHERE CODIGO IN (:titulos) ORDER BY DOCUMENTO`, { titulos }, transaction);
		const comBoleto = new Set((await registrados(titulos)).map((b) => int(b.codigo)));
		for (const t of linhas) {
			const motivos = [];
			if (Number(t.pago) > 0 || t.baixado === 'S') motivos.push('já recebido');
			if (int(t.destino) > 0) motivos.push('agrupado em outro título');
			if (int(t.desconto) > 0) motivos.push('descontado');
			if (comBoleto.has(int(t.codigo))) motivos.push('com boleto registrado no banco');
			else if (t.remessa === 'S') motivos.push('em remessa');
			if (motivos.length) lista.push(`Título ${t.documento || t.codigo}: ${motivos.join(', ')}.`);
		}
	}
	return lista;
}

function barrar(motivos, oQue) {
	if (!motivos.length) return;
	throw new ErroOrdem('em_uso', `${oQue} não pode ser estornad${oQue.startsWith('A ') ? 'a' : 'o'}: ${motivos.slice(0, 10).join(' ')}${motivos.length > 10 ? ` E mais ${motivos.length - 10}.` : ''}`, { erros: motivos });
}

async function apagarTitulos(titulos, transaction) {
	if (!titulos.length) return;
	await executar(`DELETE FROM ${FIN()}.ct_rateio WHERE RECEBER_ID IN (:titulos)`, { titulos }, transaction);
	await executar('DELETE FROM shp_box_ct_receb WHERE ID_CT_RECEB IN (:titulos)', { titulos }, transaction);
	await executar(`DELETE FROM ${FIN()}.ct_receb WHERE CODIGO IN (:titulos)`, { titulos }, transaction);
}

/** Títulos ainda existentes ligados às notas e à ordem, travados. */
async function titulosDe(notas, ordem, transaction) {
	const nenhum = [-1];
	const linhas = await consultar(`SELECT CODIGO codigo FROM ${FIN()}.ct_receb WHERE CHAVE_MVTO IN (:notas)
		OR CODIGO IN (SELECT b.ID_CT_RECEB FROM shp_fatur_box b WHERE b.ID_FATUR IN (:notas) AND b.ID_CT_RECEB > 0)
		OR CODIGO IN (SELECT v.ID_CT_RECEB FROM shp_box_ct_receb v WHERE v.LIG_ID_ORDEM = :ordem AND v.LIG_ID_ORDEM > 0)`, { notas: notas.length ? notas : nenhum, ordem }, transaction);
	const codigos = [...new Set(linhas.map((l) => int(l.codigo)))];
	if (codigos.length) await consultar(`SELECT CODIGO FROM ${FIN()}.ct_receb WHERE CODIGO IN (:codigos) FOR UPDATE`, { codigos }, transaction);
	return codigos;
}

/** Estorna a ordem inteira: apaga notas, títulos e prévia e solta os extras. Devolve { antes, depois, notas, titulos }. */
async function estornar(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const r = await principal.transaction(async (transaction) => {
		const ordem = await travarOrdem(codigo, filtroFilial, transaction);
		const notas = (await notasDaOrdem(codigo, transaction)).map((n) => int(n.codigo));
		if (ordem.definitivo !== 'S' && !notas.length) throw new ErroOrdem('em_uso', `A ordem ${codigo} não foi faturada: não há o que estornar.`);
		const titulos = await titulosDe(notas, codigo, transaction);
		barrar(await impedimentos(notas, titulos, transaction), `A ordem ${codigo}`);
		await travaFiscal.exigirNotas(notas, 'estornar a ordem', mesFechado, transaction);
		await apagarTitulos(titulos, transaction);
		await apagarNotas(transaction, notas);
		await executar('DELETE FROM shp_fatur_box WHERE ID_FATUR IN (SELECT f.ID_FATUR FROM shp_fatur_ordem f WHERE f.ID_ORDEM = :codigo)', { codigo }, transaction);
		await executar('DELETE FROM shp_box_ct_receb WHERE LIG_ID_ORDEM = :codigo', { codigo }, transaction);
		await executar('DELETE FROM shp_fatur_ordem WHERE ID_ORDEM = :codigo', { codigo }, transaction);
		await executar('UPDATE shp_extras SET ID_FATUR = 0, ID_ORDEMFATUR = 0 WHERE ID_ORDEMFATUR = :codigo', { codigo }, transaction);
		await apagarPrevia(codigo, transaction);
		await executar("UPDATE shp_ordens_fatur SET DEFINITIVO = 'N' WHERE CODIGO = :codigo", { codigo }, transaction);
		return { antes: ordem, notas: notas.length, titulos: titulos.length };
	});
	return { ...r, depois: await ordens.ler(codigo) };
}

// ---------------------------------------------------------------- extra individual

const EXTRA_SQL = `SELECT X.ID id, X.LIG_ID_IMOVEL box, X.ID_FILIAL filial, X.LIG_ID_SERVICO servico, X.VALOR valor, X.DEB_CRE deb_cre, X.PARCELA parcela, X.TIPO_FATURAMENTO tipo, X.TIPO_IMOVEL tipo_imovel,
	IF(X.VENCIMENTO > '1900-01-01', DATE_FORMAT(X.VENCIMENTO, '%Y-%m-%d'), NULL) vencimento, X.OBSERVACAO observacao, X.ID_FATUR nota, X.ID_ORDEMFATUR ordem FROM shp_extras X`;
const extraDaLinha = (x) => ({ ...x, id: int(x.id), box: int(x.box), filial: int(x.filial), servico: int(x.servico), valor: Number(x.valor) || 0, nota: int(x.nota), ordem: int(x.ordem), observacao: txt(x.observacao) });

/** De quem cobrar: o locatário da locação ativa na empresa; sem locação, o proprietário principal. */
async function cobradoDoBox(box, filial, transaction) {
	const b = (await boxesDaOrdem({ servico: 'C', filial }, transaction)).find((x) => x.box === box);
	if (!b) return { problema: 'O box está inativo ou não existe mais.' };
	if (b.locacao) return b.locacao.cliente ? { nome: b.nome, cliente: b.locacao.cliente, tipo: 'Locatário' } : { nome: b.nome, problema: `O locatário da locação ${b.locacao.codigo} não existe mais no cadastro de clientes.` };
	const socio = b.socios.find((s) => s.principal) || b.socios[0];
	if (!socio) return { nome: b.nome, problema: `O ${b.nome} está sem locação ativa nesta empresa e sem proprietário no cadastro.` };
	return socio.cliente ? { nome: b.nome, cliente: socio.cliente, tipo: 'Proprietário' } : { nome: b.nome, problema: `O proprietário ${socio.codigo} - ${socio.nome} não tem cliente vinculado (Cadastros > Fornecedores).` };
}

/**
 * O que a janela "Faturar extras" mostra: os extras individuais em aberto do box (ou do box do extra), por empresa, com de
 * quem cobrar e as transações, séries e planos. filtroFilial: condição sobre X.ID_FILIAL.
 */
async function opcoesExtra({ box, extra }, { filtroFilial = '' } = {}) {
	let codigoBox = codigoReal(box);
	const escolhido = codigoReal(extra);
	if (escolhido) {
		const [x] = (await consultar(`${EXTRA_SQL} WHERE X.ID = :escolhido ${filtroFilial}`, { escolhido })).map(extraDaLinha);
		if (!x) throw new ErroOrdem('nao_encontrado', `Extra ${escolhido} não encontrado.`);
		if (!['M', 'I'].includes(x.tipo)) throw new ErroOrdem('invalido', `O extra ${escolhido} é de ${TIPOS[x.tipo].toLowerCase()}: ele é cobrado na ordem de faturamento.`);
		codigoBox = x.box;
	}
	if (codigoBox <= 0) throw new ErroOrdem('invalido', 'Informe o box.');
	const lista = (await consultar(`${EXTRA_SQL} WHERE X.LIG_ID_IMOVEL = :codigoBox AND X.TIPO_IMOVEL = 'B' AND X.TIPO_FATURAMENTO IN ('M', 'I') AND X.ID_FATUR <= 0 AND X.ID_ORDEMFATUR <= 0 AND X.VALOR > 0 ${filtroFilial}
		ORDER BY X.VENCIMENTO, X.ID`, { codigoBox })).map(extraDaLinha);
	const [b] = await consultar('SELECT TRIM(NUMERO) nome FROM boxes WHERE ID_BOX = :codigoBox', { codigoBox });
	const servicos = lista.length ? await consultar(`SELECT CODIGO codigo, TRIM(APLICACAO) nome FROM ${PUB()}.cad_serv WHERE CODIGO IN (:codigos)`, { codigos: [...new Set(lista.map((x) => x.servico))] }) : [];
	const nomes = new Map(servicos.map((s) => [int(s.codigo), txt(s.nome)]));
	const empresas = [];
	for (const filial of [...new Set(lista.map((x) => x.filial))]) {
		const quem = await cobradoDoBox(codigoBox, filial);
		const cadastro = quem.cliente ? (await clientes([quem.cliente])).get(quem.cliente) : null;
		const [e] = await consultar("SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome FROM empresas WHERE FILIAL = :filial", { filial });
		empresas.push({
			filial, nome: e ? txt(e.nome) : `Empresa ${filial}`, cobrado: { cliente: quem.cliente || 0, nome: cadastro ? txt(cadastro.NOME) : '', tipo: quem.tipo || '' }, problema: quem.problema || '',
			transacoes: (await ordens.opcoesDaEmpresa(filial)).transacoes,
			extras: lista.filter((x) => x.filial === filial).map((x) => ({ id: x.id, servico: x.servico, servico_nome: nomes.get(x.servico) || `Serviço ${x.servico}`, valor: x.valor, deb_cre: x.deb_cre, vencimento: x.vencimento, parcela: int(x.parcela), observacao: x.observacao })),
		});
	}
	return { box: codigoBox, box_nome: (b && txt(b.nome)) || `Box ${codigoBox}`, hoje: hoje(), empresas };
}

/** Fatura os extras individuais escolhidos (do mesmo box e da mesma empresa) numa nota só. */
async function faturarExtras(corpo, { filtroFilial = '', usuario = 0 } = {}) {
	const c = corpo || {};
	const ids = [...new Set((Array.isArray(c.extras) ? c.extras : String(c.extras || '').split(',')).map(codigoReal).filter((x) => x > 0))];
	const d = { transacao: int(c.transacao), serie: int(c.serie), plano: codigoReal(c.plano_financeiro), vencimento: dataIso(c.vencimento) };
	if (!ids.length) throw new ErroOrdem('invalido', 'Escolha ao menos um extra.');
	return principal.transaction(async (transaction) => {
		const extras = (await consultar(`${EXTRA_SQL} WHERE X.ID IN (:ids) ${filtroFilial} ORDER BY X.VENCIMENTO, X.ID FOR UPDATE`, { ids }, transaction)).map(extraDaLinha);
		const faltando = ids.filter((x) => !extras.some((e) => e.id === x));
		if (faltando.length) throw new ErroOrdem('nao_encontrado', `Extra(s) não encontrado(s): ${faltando.join(', ')}.`);
		const problemas = [];
		extras.filter((e) => !['M', 'I'].includes(e.tipo)).forEach((e) => problemas.push(`O extra ${e.id} não é individual: ele é cobrado na ordem de faturamento.`));
		const fechados = extras.filter((e) => e.nota > 0 || e.ordem > 0);
		if (fechados.length) throw new ErroOrdem('em_uso', `Já faturado(s) ou em ordem: ${fechados.map((e) => e.id).join(', ')}. Abra a janela de novo.`);
		const { box, filial } = extras[0];
		if (extras.some((e) => e.box !== box || e.filial !== filial || e.tipo_imovel !== 'B')) problemas.push('Os extras precisam ser do mesmo box e da mesma empresa.');
		if (!d.vencimento) problemas.push('Informe o vencimento.');
		else if (d.vencimento < hoje()) problemas.push('O vencimento não pode ser antes de hoje.');
		problemas.push(...await problemasDaNota({ filial, ...d }, transaction));
		const saldo = extras.reduce((t, e) => t + calc.cent(e.valor) * (e.deb_cre === 'C' ? -1 : 1), 0);
		if (saldo <= 0) problemas.push('Os créditos escolhidos cobrem a cobrança inteira: não há o que faturar.');
		const quem = await cobradoDoBox(box, filial, transaction);
		if (quem.problema) problemas.push(quem.problema);
		if (problemas.length) throw invalido(problemas);

		const cliente = (await clientes([quem.cliente], transaction)).get(quem.cliente);
		const p = await prepararNotas({ filial, transacao: d.transacao, serie: d.serie, usuario, servicos: extras.map((e) => e.servico) }, transaction);
		const cfop = buscadorCfop({ empresa: p.empresa, transacao: d.transacao, transaction });
		const lancamentos = [];
		for (const e of extras) lancamentos.push({ servico: e.servico, valor: e.deb_cre === 'C' ? -e.valor : e.valor, cfop: await cfop(cliente, e.servico) });
		let nota;
		try {
			nota = await gravarNota(p, {
				cliente, data: hoje(), vencimento: d.vencimento, plano: d.plano, itens: calc.itensDaNota([{ box, itens: lancamentos }]), lancamentos, observacoes: '',
				historico: `Faturamento Extra, Box: ${quem.nome}`, boxNomes: [quem.nome], primeiroBox: box,
			}, transaction);
		} catch (erro) {
			if (erro instanceof ErroNumeracao) throw new ErroOrdem(erro.status === 409 ? 'em_uso' : 'invalido', erro.message);
			throw erro;
		}
		await executar('UPDATE shp_extras SET ID_FATUR = :nota WHERE ID IN (:ids)', { nota: nota.nota, ids }, transaction);
		return { ...nota, box, box_nome: quem.nome, filial, cliente: quem.cliente, cliente_nome: txt(cliente.NOME), extras: ids, avisos: avisosDaNota(p) };
	});
}

/** Estorna a nota do extra individual: apaga a nota e o título e reabre todos os extras dela. */
async function estornarExtra(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	return principal.transaction(async (transaction) => {
		const [x] = (await consultar(`${EXTRA_SQL} WHERE X.ID = :codigo ${filtroFilial} FOR UPDATE`, { codigo }, transaction)).map(extraDaLinha);
		if (!x) throw new ErroOrdem('nao_encontrado', `Extra ${codigo} não encontrado.`);
		if (x.ordem > 0) throw new ErroOrdem('em_uso', `O extra ${codigo} foi cobrado na ordem de faturamento ${x.ordem}. Estorne a ordem.`);
		if (x.nota <= 0) throw new ErroOrdem('em_uso', `O extra ${codigo} não foi faturado: não há o que estornar.`);
		const extras = (await consultar(`${EXTRA_SQL} WHERE X.ID_FATUR = :nota FOR UPDATE`, { nota: x.nota }, transaction)).map(extraDaLinha);
		const [n] = await consultar('SELECT NUMERO_NF numero FROM cad_nf WHERE CODIGO = :nota', { nota: x.nota }, transaction);
		const [daOrdem] = await consultar('SELECT ID_ORDEM ordem FROM shp_fatur_ordem WHERE ID_FATUR = :nota LIMIT 1', { nota: x.nota }, transaction);
		if (daOrdem) throw new ErroOrdem('em_uso', `A nota do extra ${codigo} é da ordem de faturamento ${daOrdem.ordem}. Estorne a ordem.`);
		const titulos = await titulosDe([x.nota], 0, transaction);
		barrar(await impedimentos([x.nota], titulos, transaction), `O extra ${codigo}`);
		await travaFiscal.exigirNotas([x.nota], 'estornar o extra', mesFechado, transaction);
		await apagarTitulos(titulos, transaction);
		await apagarNotas(transaction, [x.nota]);
		await executar('UPDATE shp_extras SET ID_FATUR = 0 WHERE ID_FATUR = :nota', { nota: x.nota }, transaction);
		return { nota: n ? int(n.numero) : 0, extras: extras.map((e) => e.id), titulos: titulos.length };
	});
}

module.exports = {
	faturar, estornar, opcoesExtra, faturarExtras, estornarExtra, descrever, br,
	// usados também pela chamada de capital (shp_chamada_capital.js)
	impedimentos, barrar, apagarTitulos,
};
