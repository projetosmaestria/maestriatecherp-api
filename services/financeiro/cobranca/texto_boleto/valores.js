const { moedaExtenso } = require('../../../documentos/formatar');

/*
 * Valores das variáveis do texto do boleto a partir dos registros já lidos (dados.js) ou do exemplo da prévia (exemplo.js).
 * Os formatos são os do SAX desktop: R$ sem o símbolo, datas dd/mm/aaaa, número da nota com 9 dígitos.
 */

const n = (x) => Number(x) || 0;
const t = (x) => String(x === undefined || x === null ? '' : x).trim();
const arred = (x, casas = 2) => Number(`${Math.round(`${n(x)}e${casas}`)}e-${casas}`) || 0;
const decimal = (x, casas = 2) => n(x).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const moeda = (x) => decimal(x, 2);
const porcento = (parte, todo) => `${moeda(n(todo) > 0 ? (n(parte) / n(todo)) * 100 : 0)}%`;
const iso = (d) => {
	const s = d instanceof Date ? (Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)) : t(d).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' ? s : '';
};
const dataBr = (d) => iso(d).split('-').reverse().join('/');
const zeros = (x, tamanho) => String(n(x)).padStart(tamanho, '0');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "Rua, número - complemento", como o desktop. */
const endereco = (rua, numero, complemento) => `${t(rua)}${t(numero) ? `, ${t(numero)}` : ''}${t(complemento) ? ` - ${t(complemento)}` : ''}`;

/** Endereço de um sufixo do cadastro ('' principal, '_c' cobrança, '_e' entrega). */
const enderecoDe = (c, s = '') => ({
	rua: endereco(c[`endereco${s}`], c[`numero${s}`], c[`complemento${s}`]),
	bairro: t(c[`bairro${s}`]), cep: t(c[`cep${s}`]), cidade: t(c[`cidade${s}`]), estado: t(c[`estado${s}`]),
});
const enderecoCobranca = (c) => enderecoDe(c, t(c.endereco_c) ? '_c' : '');

function empresaL(e = {}) {
	const x = enderecoDe(e);
	return { L7: t(e.razao_social), L8: t(e.nome_fantasia), L9: x.rua, M0: x.bairro, M1: x.cep, M2: x.cidade, M3: x.estado, M4: t(e.cnpj), M5: t(e.inscricao), M6: t(e.telefone), M7: t(e.fax), M8: t(e.email) };
}

function doRecebimento({ titulo = {}, tipo = {}, cliente = {}, empresa = {}, nota = null }) {
	const e = enderecoCobranca(cliente);
	const emissao = iso(nota && nota.data_emissao);
	const extenso = moedaExtenso(titulo.valor).toUpperCase().padEnd(150, '*');
	const historico = t(titulo.historico).replace(/\s*[\r\n]+\s*/g, ' ');
	return { geral: {
		A0: `${zeros(titulo.parcela, 2)}/${zeros(titulo.qtde_parcelas, 2)}`,
		A1: dataBr(titulo.vencimento), A2: dataBr(titulo.data_lancamento), A3: t(titulo.documento), A4: moeda(titulo.valor),
		A5: `Após o vencimento cobrar juros/dia de R$ ${moeda(arred(n(titulo.valor) * (n(tipo.juros) / 100)))}`,
		A6: `Após o vencimento cobrar multa de     R$ ${moeda(arred(n(titulo.valor) * (n(tipo.multa) / 100)))}`,
		B5: extenso.slice(0, 50), B6: extenso.slice(50, 100), B7: extenso.slice(100, 150),
		B8: moeda(titulo.valor), B9: nota ? zeros(nota.numero_nf, 9) : '',
		C0: emissao.slice(8, 10), C1: emissao ? MESES[Number(emissao.slice(5, 7)) - 1] : '', C2: emissao.slice(2, 4), C3: emissao.slice(0, 4),
		D0: historico.slice(0, 100), D1: historico.slice(100, 200), D2: historico.slice(200, 300), D6: t(titulo.historico_cobranca).slice(100, 150),
		A7: t(cliente.nome), C6: t(cliente.telefone_com), A8: e.rua, A9: e.bairro, B0: e.cep, B1: e.cidade, B2: e.estado, B3: t(cliente.cpf), B4: t(cliente.rg),
		...empresaL(empresa),
	} };
}

function doProduto(p, i, nota) {
	const total = arred(n(p.quantidade) * n(p.valor_unitario));
	const casasUnit = Math.max(2, n(nota.dec_unit));
	const descUnit = n(p.quantidade) > 0 ? n(p.valor_desconto) / n(p.quantidade) : 0;
	return {
		D2: zeros(i + 1, 3), D3: t(p.produto), D4: t(p.num_fabricante), D5: t(p.num_original), Á4: t(p.outro_cod), D6: t(p.descricao), N6: t(p.descr_reduz), S4: t(p.aplicacao), X3: t(p.complemento),
		X5: t(p.observacoes).split(/\r?\n/)[0], W6: t(p.msg_produto), S6: t(p.marca), D7: t(p.cod_ncm), O4: t(p.ncm), D8: t(p.cst), Q0: t(p.cfop), D9: t(p.unidade),
		E0: decimal(p.quantidade, Math.max(0, n(nota.dec_qtde))), E1: decimal(p.valor_unitario, casasUnit),
		X8: moeda(arred(descUnit)), X4: decimal(n(p.valor_unitario) - arred(descUnit, casasUnit), casasUnit),
		E2: moeda(total), E3: moeda(p.valor_desconto), E4: porcento(p.valor_desconto, n(p.quantidade) * n(p.valor_unitario)), E5: moeda(total - n(p.valor_desconto)),
		E6: `${Math.round(n(p.aliq_icms))}%`, W8: t(p.just_icms),
	};
}

function doServico(s) {
	const total = arred(n(s.quantidade) * n(s.valor_unitario));
	return {
		E8: zeros(s.item, 3), E9: t(s.servico), F0: t(s.aplicacao), O6: t(s.complemento) || t(s.aplicacao), F1: t(s.grupo), F2: t(s.marca), F3: t(s.modelo), Q1: t(s.cfop),
		F4: moeda(s.quantidade), F5: moeda(s.valor_unitario), F6: moeda(total), F7: moeda(s.valor_desconto), F8: porcento(s.valor_desconto, n(s.quantidade) * n(s.valor_unitario)),
		F9: moeda(total - n(s.valor_desconto)), Ê0: t(s.outro_cod),
	};
}

const daParcela = (p) => ({ G1: zeros(p.parcela, 2), N0: t(p.documento), G2: moeda(p.valor), G3: dataBr(p.vencimento), G4: t(p.tipo) });

function doFaturamento({ nota: x, cliente: c = {}, vendedor: vd = {}, transportadora: tr = {}, empresa = {}, produtos = [], servicos = [], parcelas = [], titulo = {} }) {
	if (!x) return { geral: {}, produtos: [], servicos: [], parcelas: [] };
	const e = enderecoCobranca(c);
	// Entrega: o endereço da nota; sem ele, o de entrega do cadastro; sem os dois, o principal
	const doFaturado = enderecoDe({ endereco: x.endereco_cli_for, numero: x.numero_cli_for, complemento: x.complemento_cli_for, bairro: x.bairro_cli_for, cep: x.cep_cli_for, cidade: x.cidade_cli_for, estado: x.estado_cli_for });
	const entrega = doFaturado.rua ? doFaturado : enderecoDe(c, t(c.endereco_e) ? '_e' : '');
	const vend = enderecoDe(vd);
	const transp = enderecoDe(tr);
	const descontos = n(x.desc_prod) + n(x.desc_serv);
	return {
		geral: {
			A0: t(x.codigo_cli_for), A1: t(c.nome), A2: t(c.apelido), A3: e.rua, A4: e.bairro, A5: e.cep, A6: e.cidade, A7: e.estado, A8: t(c.cpf), A9: t(c.rg),
			B0: t(c.telefone_com), B1: t(c.telefone_res), B2: t(c.celular), B3: t(c.email), B4: t(c.contato),
			Q9: entrega.rua, R9: entrega.bairro, T7: entrega.cep, T8: entrega.cidade, T9: entrega.estado,
			H9: zeros(x.numero_nf, 9), I2: dataBr(x.data_emissao), I3: t(x.hora_saida_entrada), I4: dataBr(x.data_saida_entrada), I10: dataBr(x.data_emissao).slice(3),
			I0: t(x.natureza), I1: t(x.cfop), H7: x.ent_sai === 'E' ? 'X' : ' ', H8: x.ent_sai === 'E' ? ' ' : 'X', G0: t(x.forma_pgto), Q8: t(x.centro_custo),
			I5: String(Math.round(n(x.quantidade))), I6: t(x.especie), I7: moeda(x.peso_bruto), I8: moeda(x.peso_liquido),
			I9: t(x.dados1), J0: t(x.dados2), J1: t(x.dados3), J2: t(x.dados4), J3: t(x.dados5), N5: t(x.observacoes), J4: x.frete === 'C' ? '1' : '2', Z3: t(titulo.historico_cobranca),
			J5: t(x.just_icms), N3: t(x.just_icms_2), N4: t(x.just_icms_3), X0: t(x.just_inclusao_dig_1), X1: t(x.just_inclusao_dig_2), X2: t(x.just_inclusao_dig_3),
			L5: moeda(x.total_nf), L6: moeda(n(x.total_nf) + descontos), S7: moeda(x.credito_utilizado), S8: moeda(n(x.total_nf) - n(x.credito_utilizado)), S9: moeda(n(x.total_nf) + descontos - n(x.credito_utilizado)),
			K5: moeda(x.total_produtos), K6: moeda(n(x.total_produtos) - n(x.desc_prod)), K7: moeda(x.desc_prod), K8: porcento(x.desc_prod, x.total_produtos),
			K9: moeda(x.total_servicos), L0: moeda(n(x.total_servicos) - n(x.desc_serv)), L1: moeda(x.desc_serv), L2: porcento(x.desc_serv, x.total_servicos),
			L3: moeda(descontos), L4: porcento(descontos, n(x.total_produtos) + n(x.total_servicos)), K3: moeda(x.valor_frete), K4: moeda(x.valor_seguro), K2: moeda(x.valor_outras_despesas),
			J6: moeda(x.base_icms), J7: moeda(x.valor_icms), J8: moeda(x.base_icms_sub), J9: moeda(x.valor_icms_sub), K0: moeda(x.valor_ipi), K1: moeda(x.issqn),
			Y4: moeda(x.inss), Y5: moeda(x.irrf), Y6: moeda(x.csll_dest), Y7: moeda(x.cofins_dest), Y8: moeda(x.pis_dest), Z1: moeda(n(x.valor_icms) - n(x.valor_icms_rec)), Z2: moeda(x.valor_icms_rec),
			C1: t(vd.codigo), C2: t(vd.nome), C3: t(vd.apelido), C4: vend.rua, C5: vend.bairro, C6: vend.cep, C7: vend.cidade, C8: vend.estado, C9: t(vd.telefone), D0: t(vd.celular), D1: t(vd.email),
			G5: t(tr.nome), G6: transp.rua, G7: transp.bairro, G8: transp.cep, G9: transp.cidade, H0: transp.estado, H1: t(tr.cpf), H2: t(tr.rg),
			H3: t(x.placa_veiculo), H4: t(x.estado_veiculo), H5: t(x.numero), H6: t(x.marca),
			...empresaL(empresa),
		},
		produtos: produtos.map((p, i) => doProduto(p, i, x)),
		servicos: servicos.map(doServico),
		parcelas: parcelas.map(daParcela),
	};
}

const montar = (origem, registros) => (origem === 'FATURAMENTO' ? doFaturamento(registros) : doRecebimento(registros));

module.exports = { montar };
