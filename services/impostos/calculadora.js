const { D, Decimal, currency } = require('./dinheiro');
const { dbDaEmpresa } = require('./banco');
const { carregarContexto, ErroImposto } = require('./contexto');
const { normalizarItem } = require('./entrada');
const { calcularItemImposto } = require('./calculo/item');
const { resolverRegraIcms } = require('./regras/icms');
const { resolverRegraIpiII } = require('./regras/ipi_ii');
const { resolverRegraCofins } = require('./regras/pis_cofins');
const { resolverRegraFcp } = require('./regras/fcp');
const { resolverRegraCfop } = require('./regras/cfop');
const { int } = require('./regras/produto');
const { resolverRegraIbsCbsProduto } = require('./regras/ibs_cbs');
const { calcularItemIbsCbs, totalizarIbsCbs, baseIbsCbsProduto } = require('./calculo/ibs_cbs');

/*
 * CalculadoraImpostos: ponto único de cálculo de impostos do SAXWeb (plano em docs/plano_calculo_impostos.md).
 * Substitui o POST /sax/imposto do SAX desktop com o MESMO contrato de entrada e de saída (Anexo A). Reproduz o comportamento do
 * serviço atual (paridade), inclusive o que parece defeito; correções entram depois, no SAX, e são replicadas aqui (decisão D2).
 *
 * Fase atual: ICMS, ST, DIFAL, FCP, IPI, PIS, COFINS e CFOP por item e totais do documento. ISS, retenções e IBS/CBS entram nas
 * próximas etapas (D6: primeira versão com tudo).
 *
 * SOMENTE LEITURA: não grava nada. Quem grava (mvto_tributos, pro_orca) usa o resultado.
 */

const sim = (b) => (b ? 'S' : 'N');

/** CTM (percentual do CNAE principal do cliente) da regra de ICMS, para a variante de ST "C". */
async function ctmDoCliente(db, clienteId, regraIcms) {
	if (!clienteId || !regraIcms) return D(0);
	const [r] = await db.consultar(
		`SELECT ra.CTM FROM ${db.publico}.cli_ativ ca LEFT OUTER JOIN ${db.publico}.regras_ativ ra ON ra.CNAE = ca.ATIVIDADE
		 WHERE ca.SEQUENCIA = 1 AND ca.CLIENTE = :cliente AND ra.REGRA = :regra LIMIT 1`, { cliente: clienteId, regra: regraIcms });
	return currency(r ? r.CTM : 0);
}

/** ICMS-ST unitário da última nota de entrada do produto na filial (getValorUnitarioICMSSTUltimaNotaEntrada). */
async function stUnitarioUltimaEntrada(db, produtoId, filialId) {
	if (int(filialId) <= 0) return D(0);
	const [r] = await db.consultar(
		`SELECT mt.VALOR_SUBST, mp.QUANTIDADE FROM ${db.principal}.mvto_tributos mt
		   INNER JOIN ${db.principal}.mvto_produtos mp ON mp.CHAVE_MVTO = mt.CHAVE_MVTO AND mp.ITEM = mt.ITEM AND mp.PRODUTO = mt.PRODUTO
		   INNER JOIN ${db.principal}.cad_nf nf ON nf.CODIGO = mp.CHAVE_MVTO
		   INNER JOIN ${db.principal}.transacoes t ON t.FILIAL = nf.FILIAL AND t.CODIGO = nf.TRANSACAO
		  WHERE nf.FILIAL = :filial AND t.ENT_SAI = 'E' AND mt.PRODUTO = :produto
		  ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 1`, { filial: int(filialId), produto: int(produtoId) });
	if (r && D(r.VALOR_SUBST).gt(0) && D(r.QUANTIDADE).gt(0)) return D(r.VALOR_SUBST).div(D(r.QUANTIDADE));
	return D(0);
}

class CalculadoraImpostos {
	/** @param {{dbFactory?: Function}} [opcoes]  dbFactory(transaction) -> db; padrão: empresa da requisição */
	constructor(opcoes = {}) { this.dbFactory = opcoes.dbFactory || dbDaEmpresa; }

	/**
	 * Calcula os impostos de um documento (pedido, orçamento, nota...). Mesmo corpo do POST /sax/imposto.
	 * @param {object} entrada  { filial_id, cliente_id|fornecedor_id|..._cpfcnpj, codigo_transacao?, indicador_presenca?, frete?, produtos[] }
	 * @param {{transaction?: object}} [opcoes]
	 * @returns {Promise<object>} { base_*, valor_*, ..., produtos: [...] } (números JSON, como o serviço do desktop)
	 */
	async calcularDocumento(entrada, opcoes = {}) {
		if (!entrada || !Array.isArray(entrada.produtos) || entrada.produtos.length === 0) throw new ErroImposto('Pelo menos um produto deve ser informado');
		const db = this.dbFactory(opcoes.transaction || null);
		const { empresa, destinatario } = await carregarContexto(db, entrada);
		const codigoTransacao = int(entrada.codigo_transacao);
		const indicadorPresenca = entrada.indicador_presenca === undefined || entrada.indicador_presenca === null ? -1 : int(entrada.indicador_presenca);

		// IBS/CBS é opcional (calcular_ibscbs: true) e sai em chaves novas (`ibscbs`), sem alterar o contrato atual do serviço do desktop
		const comIbsCbs = ['true', 's', '1'].includes(String(entrada.calcular_ibscbs).toLowerCase());
		const itens = [];
		let sequencia = 0;
		for (const itemJson of entrada.produtos) {
			sequencia++;
			const item = await normalizarItem(db, itemJson, sequencia);
			itens.push(await this.calcularItem(db, { empresa, destinatario, item, codigoTransacao, indicadorPresenca, modalidadeFrete: entrada.frete, comIbsCbs }));
		}
		return this.totalizar(itens);
	}

	/** Cálculo de um item já normalizado: resolve as regras (como o serviço atual) e roda o motor. */
	async calcularItem(db, { empresa, destinatario, item, codigoTransacao, indicadorPresenca, modalidadeFrete, comIbsCbs = false }) {
		const consumidor = sim(destinatario.consumidorFinal);
		const base = {
			regimeOrig: empresa.regimeTributario, regimeDest: destinatario.regimeTributario, tipoEmprOrig: empresa.atividade, tipoEmprDest: destinatario.atividade,
			suframaOrig: empresa.suframa !== '', suframaDest: destinatario.suframa !== '', localDest: destinatario.codigoIBGECidade, produto: item.produtoId, filial: empresa.codigo,
		};
		// PARIDADE (Anexo D, D.8): as regras recebem transação 0 e tipo 'V'; presença e frete não são informados ao ICMS
		const icms = await resolverRegraIcms(db, { ...base, ufOrig: empresa.estado, ufDest: destinatario.estado, contribDest: destinatario.contribuinte, consumFinalDest: consumidor, tipoTrans: 'V', codTransacao: 0, clienteId: destinatario.tipo === 'C' ? destinatario.codigo : 0 });
		const cofins = await resolverRegraCofins(db, { ...base, origem: empresa.estado, destino: destinatario.estado, pessoaDest: '', consumFinalDest: consumidor, tipoTrans: 'V', padroniz: 'N', prodServ: 'P', codProdServ: item.produtoId, codCFOP: 0, codTransacao: 0, ufDestino: destinatario.estado });
		const ipi = await resolverRegraIpiII(db, { ...base, entSai: 'S', origem: empresa.estado, destino: destinatario.estado, tipoTrans: 'V', consumFinalDest: consumidor, codTransacao: 0 });
		const fcp = await resolverRegraFcp(db, { ufDest: destinatario.estado, tipoTrans: 'V', produto: item.produtoId, contribuinteDest: destinatario.contribuinte, consumidorFinalDest: consumidor, atividadeEmpresa: destinatario.atividade });

		const ctmCliente = icms.ctm === 'C' ? await ctmDoCliente(db, destinatario.tipo === 'C' ? destinatario.codigo : 0, icms.regra) : D(0);
		const stUnit = (cofins.subtrairICMSSTBaseCofins || cofins.subtrairICMSSTBasePIS) ? await stUnitarioUltimaEntrada(db, item.produtoId, empresa.codigo) : D(0);

		const r = calcularItemImposto(item, { ipi, icms, cofins, fcp }, { empresa, destinatario, ctmCliente, stUnitUltimaEntrada: stUnit });

		let cfop = '';
		if (codigoTransacao !== 0) {
			cfop = await resolverRegraCfop(db, {
				origem: empresa.estado, destino: destinatario.estado, substTribut: D(icms.aliqSubst).gt(0) || String(icms.cst).substr(1, 2) === '60' || String(icms.cst).substr(1, 3) === '500',
				tipoEmprOrig: empresa.atividade, tipoEmprDest: destinatario.atividade, contribDest: destinatario.contribuinte, prodServ: 'P', codProdServ: item.produtoId,
				filial: empresa.codigo, transacao: codigoTransacao, suframaDest: destinatario.suframa === 'S', consumidorFinal: consumidor, indicadorPresenca, modalidadeFrete: freteComoNumero(modalidadeFrete),
			});
		}
		let ibscbs = null;
		if (comIbsCbs) {
			// Como a tela de NF: tipo e código REAIS da transação (o serviço atual não calcula IBS/CBS)
			let tipoTransacao = 'V';
			if (codigoTransacao !== 0) {
				const [tr] = await db.consultar(`SELECT TIPO FROM ${db.principal}.transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`, { filial: empresa.codigo, codigo: codigoTransacao });
				if (tr && tr.TIPO) tipoTransacao = String(tr.TIPO)[0];
			}
			const regraIbs = await resolverRegraIbsCbsProduto(db, {
				ufOrig: empresa.estado, ufDest: destinatario.estado, regimeOrig: empresa.regimeTributario, regimeDest: destinatario.regimeTributario,
				tipoEmprOrig: empresa.atividade, tipoEmprDest: destinatario.atividade, contribDest: destinatario.contribuinte, consumFinalDest: consumidor, tipoTransacao,
				suframaOrig: empresa.suframa !== '', suframaDest: destinatario.suframa !== '', localDest: destinatario.codigoIBGECidade, produto: item.produtoId,
				transacaoId: codigoTransacao, empresaId: empresa.codigo, clienteId: destinatario.tipo === 'C' ? destinatario.codigo : 0, indicadorPresenca, modalidadeFrete: freteComoNumero(modalidadeFrete),
			});
			ibscbs = { regra: regraIbs, r: calcularItemIbsCbs(baseIbsCbsProduto(item.bruto, item.desconto, r.valorICMS), regraIbs) };
		}
		return { item, regras: { icms, cofins, ipi, fcp }, r, cfop, ibscbs };
	}

	/** Monta a resposta no formato do serviço do desktop (Anexo A, A.3 e A.4). */
	totalizar(itens) {
		const soma = (campo) => itens.reduce((a, i) => a.plus(i.r[campo]), D(0));
		// FORMATO REAL DO SERVIÇO (conferido em chamadas registradas no log do dp, 05/11/2026): todo valor sai como TEXTO com 2 casas
		// ("10.14", "1.00"); só item, produto_id e regra_* são números, e subtrair_desconto_base_ipi é booleano.
		const n = (v) => D(v).toFixed(2, Decimal.ROUND_HALF_UP);
		return {
			base_pis: n(soma('basePIS')), valor_pis: n(soma('valorPIS')),
			base_cofins: n(soma('baseCOFINS')), valor_cofins: n(soma('valorCOFINS')),
			base_difal: n(soma('baseDIFAL')), valor_difal: n(soma('valorDIFAL')),
			base_icms: n(soma('baseICMS')), valor_icms: n(soma('valorICMS')),
			base_icmsst: n(soma('baseICMSST')), valor_icmsst: n(soma('valorICMSST')),
			base_ipi: n(soma('baseIPI')), valor_ipi: n(soma('valorIPI')),
			base_fcp: n(soma('baseFCP')), valor_fcp: n(soma('valorFCP')),
			valor_recolhimento: n(soma('valorRecolhimento')),
			...(itens.some((i) => i.ibscbs) ? { ibscbs: formatarTotalIbsCbs(totalizarIbsCbs(itens.filter((i) => i.ibscbs).map((i) => i.ibscbs.r)), n) } : {}),
			produtos: itens.map(({ item, regras: { icms, cofins, ipi, fcp }, r, cfop, ibscbs }) => ({
				item: item.sequencia, produto_id: item.produtoId, cfop,
				regra_pis_cofins: cofins.regra, aliquota_pis: n(cofins.aliqPIS), incidencia_pis: n(cofins.incidenciaPIS), base_pis: n(r.basePIS), valor_pis: n(r.valorPIS), cst_pis: cofins.cstPis,
				aliquota_cofins: n(cofins.aliqCofins), incidencia_cofins: n(cofins.incidenciaCOFINS), base_cofins: n(r.baseCOFINS), valor_cofins: n(r.valorCOFINS), cst_cofins: cofins.cstCofins,
				aliquota_difal: n(icms.aliquotaDIFAL), base_difal: n(r.baseDIFAL), valor_difal: n(r.valorDIFAL),
				regra_icms: icms.regra, aliquota_icms: n(icms.aliqICMS), incidencia_icms: n(icms.incidICMS), base_icms: n(r.baseICMS), valor_icms: n(r.valorICMS), cst_icms: icms.cst,
				diferimento_icms: n(icms.diferICMS), aliquota_icms_subtracao: n(icms.aliqSubtr), incidencia_icms_subtracao: n(icms.incidSubtr),
				aliquota_icmsst: n(icms.aliqSubst), incidencia_icmsst: n(icms.incidSubst), margem_icmsst: n(icms.margemSubst), pauta_icmsst: n(icms.pautaSubst),
				base_icmsst: n(r.baseICMSST), valor_icmsst: n(r.valorICMSST),
				regra_ipi: ipi.regra, aliquota_ipi: n(ipi.aliqValIPI), base_ipi: n(r.baseIPI), valor_ipi: n(r.valorIPI), cst_ipi: ipi.cstIPI, subtrair_desconto_base_ipi: ipi.subtrairDescontoBaseIPI,
				regra_fcp: fcp.regra, aliquota_fcp: n(fcp.aliquota), base_fcp: n(r.baseFCP), valor_fcp: n(r.valorFCP),
				valor_recolhimento: n(r.valorRecolhimento), valor_total_liquido: n(r.valorTotalLiquido),
				...(ibscbs ? { ibscbs: formatarItemIbsCbs(ibscbs, n) } : {}),
			})),
		};
	}
}

/** IBS/CBS de um item na saída (chaves novas; valores em texto com 2 casas, como o resto da resposta). */
function formatarItemIbsCbs({ regra, r }, n) {
	return {
		regra_ibscbs: regra.id, situacao_tributaria_ibscbs_id: regra.situacaoTributariaId, classificacao_tributaria_ibscbs_id: regra.classificacaoTributariaId, classificacao_tributaria_ibscbs: regra.classificacaoTributaria,
		valor_base_ibscbs: n(r.valorBaseCalculo),
		aliquota_ibs_estadual: n(regra.aliquotaIbsEstadual), aliquota_ibs_municipal: n(regra.aliquotaIbsMunicipal), aliquota_cbs: n(regra.aliquotaCbs),
		reducao_aliquota_ibs_estadual: n(regra.reducaoAliquotaIbsEstadual), reducao_aliquota_ibs_municipal: n(regra.reducaoAliquotaIbsMunicipal), reducao_aliquota_cbs: n(regra.reducaoAliquotaCbs),
		aliquota_efetiva_ibs_estadual: n(r.aliquotaEfetivaIbsEstadual), aliquota_efetiva_ibs_municipal: n(r.aliquotaEfetivaIbsMunicipal), aliquota_efetiva_cbs: n(r.aliquotaEfetivaCbs),
		diferimento_ibs_estadual: n(regra.diferimentoIbsEstadual), diferimento_ibs_municipal: n(regra.diferimentoIbsMunicipal), diferimento_cbs: n(regra.diferimentoCbs),
		devolucao_ibs_estadual: regra.devolucaoIbsEstadual, devolucao_ibs_municipal: regra.devolucaoIbsMunicipal, devolucao_cbs: regra.devolucaoCbs,
		valor_ibs_estadual: n(r.valorIbsEstadual), valor_ibs_municipal: n(r.valorIbsMunicipal), valor_cbs: n(r.valorCbs),
		valor_diferimento_ibs_estadual: n(r.valorDiferimentoIbsEstadual), valor_diferimento_ibs_municipal: n(r.valorDiferimentoIbsMunicipal), valor_diferimento_cbs: n(r.valorDiferimentoCbs),
		situacao_tributaria_regular_ibscbs_id: regra.situacaoTributariaRegularId, classificacao_tributaria_regular_ibscbs: regra.classificacaoTributariaRegular,
		aliquota_ibs_estadual_regular: n(regra.aliquotaIbsEstadualRegular), aliquota_ibs_municipal_regular: n(regra.aliquotaIbsMunicipalRegular), aliquota_cbs_regular: n(regra.aliquotaCbsRegular),
		valor_ibs_estadual_regular: n(r.valorIbsEstadualRegular), valor_ibs_municipal_regular: n(r.valorIbsMunicipalRegular), valor_cbs_regular: n(r.valorCbsRegular),
	};
}

function formatarTotalIbsCbs(t, n) {
	return {
		valor_base_ibscbs: n(t.valorBaseCalculo), valor_ibs_estadual: n(t.valorIbsEstadual), valor_ibs_municipal: n(t.valorIbsMunicipal), valor_cbs: n(t.valorCbs),
		valor_diferimento_ibs_estadual: n(t.valorDiferimentoIbsEstadual), valor_diferimento_ibs_municipal: n(t.valorDiferimentoIbsMunicipal), valor_diferimento_cbs: n(t.valorDiferimentoCbs),
		valor_tributo_devolvido_ibs_estadual: n(t.valorTributoDevolvidoIbsEstadual), valor_tributo_devolvido_ibs_municipal: n(t.valorTributoDevolvidoIbsMunicipal), valor_tributo_devolvido_cbs: n(t.valorTributoDevolvidoCbs),
		valor_ibs_estadual_regular: n(t.valorIbsEstadualRegular), valor_ibs_municipal_regular: n(t.valorIbsMunicipalRegular), valor_cbs_regular: n(t.valorCbsRegular),
	};
}

/** O JSON manda a modalidade do frete como letra ('C','F','S','D'...); a regra só distingue "sem frete" (5). Mapa de StrToFreteCompradorSax. */
function freteComoNumero(frete) {
	// TODO(fase 2, a confirmar com StrToFreteCompradorSax do ACBr): 'S' (sem frete) = 5. O padrão -1 desliga a regra "presencial sem frete".
	return String(frete || '').toUpperCase() === 'S' ? 5 : -1;
}

module.exports = { CalculadoraImpostos, ctmDoCliente, stUnitarioUltimaEntrada };
