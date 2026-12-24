const regrasSaida = require('../nota_saida_nucleo/regras');
const codigos = require('../../fiscal/tributacao/codigos');
const { paraLatin1 } = require('../../../utils/latin1');

/*
 * Regras puras da nota de saída manual (etapa 2 do faturamento de saída, docs/faturamento_saida/02_nota_saida_manual.md).
 * Sem banco: leitura do corpo, tipos de transação aceitos, parcelas pela forma de pagamento, rateio do desconto geral,
 * transporte e volumes, exportação e drawback, e as permissões que o corpo pede.
 *
 * Fonte no desktop: VENDAS/NF.pas (TForm_NF.btnGravarClick l. 28372-36081, GeraParcelas l. 37421).
 */

const num = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
	return Number.isFinite(n) ? n : 0;
};
const informado = (v) => v !== undefined && v !== null && v !== '';
const inteiro = (v) => Math.trunc(num(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => texto(v).toUpperCase() === 'S';
const { arred } = regrasSaida;
const dataIso = (v) => {
	const t = String(v || '').split('T')[0].substring(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) ? t : '';
};

// Tipos de transação da nota manual (decisão 1): V venda, O outras saídas, D devolução, L complementar
const TIPOS = { V: 'venda', O: 'outras saídas', D: 'devolução', L: 'complementar' };
// Crédito/financeiro da devolução e das outras notas (transacoes.GERA_CREDITO, NF.pas l. 35197-35300)
const GERA_CREDITO = ['CREDITO', 'DEBITO', 'CONTA_RECEBER', 'CONTA_PAGAR', 'NAO_GERAR'];
// Drawback só nos CFOPs de exportação com ato concessório (NF.pas l. 7755)
const CFOPS_DRAWBACK = ['7127', '7211'];

/* Permissões conferidas na API (decisão 9). Nomes como em Resources/Permissoes/PERMISSOES.xml do desktop. */
const PERMISSOES = {
	acessar: { codigo: '031.01', nome: 'Acessar' },
	forma: { codigo: '031.02', nome: 'Alterar Forma de pagamento' },
	vendedor: { codigo: '031.03', nome: 'Alterar Vendedor' },
	precoMinimo: { codigo: '031.06', nome: 'Preço abaixo do mínimo' },
	dataEmissao: { codigo: '031.07', nome: 'Alterar Data de Emissão' },
	liberarVenda: { codigo: '031.08', nome: 'Liberar venda' },
	formaPersonalizada: { codigo: '031.11', nome: 'Usar Forma de Pgto. Personalizada' },
	vencimentos: { codigo: '031.19', nome: 'Alterar vencim. das parc. (Formas de Pgto. Não Personal.)', alternativa: '031.12' },
	tabela: { codigo: '031.13', nome: 'Alterar Tabela de Preços' },
	responsavel: { codigo: '031.14', nome: 'Alterar Cliente/Fornecedor (Financeiro)' },
	custo: { codigo: '031.15', nome: 'Alterar Custos do Produto/Serviço do Faturamento' },
	adicional: { codigo: '031.21', nome: 'Alterar o campo Adicional Financeiro' },
	abaixoCusto: { codigo: '031.22', nome: 'Permitir venda abaixo do custo' },
	tributos: { codigo: '033.19', nome: 'Alterar tributos do Faturamento' },
	ratear: { codigo: '115.21', nome: 'Ratear' },
	teto: { codigo: '115.22', nome: 'Lançamentos acima do teto de gastos' },
};

/**
 * Situação do item (menu Situação da grade no desktop, NF.pas l. 44650-44800; mvto_produtos/mvto_servicos.STATUS). O que
 * muda em cada uma vem da transação (decisão 5 de 23/12/2026):
 *   cobra     CUSTO_{X}_{PROD|SERV}: sem ela o item sai com valor zero
 *   estoque   MOV_ESTOQUE_{X}_PROD: sem ela o produto não mexe no estoque (nem pede lotes)
 *   comissao  COMIS_{X}_{PROD|SERV}: sem ela o item não gera comissão
 */
const SITUACOES = { A: 'Aprovado', C: 'Cortesia', G: 'Garantia', D: 'Repasse direto' };
const COLUNA_SITUACAO = { C: 'CORTESIA', G: 'GARANTIA', D: 'REPASSE' };
/** O que a transação faz com o item na situação. tipo: P (produto) ou S (serviço). Pura. */
function regraSituacao(tr, situacao, tipo) {
	const nome = COLUNA_SITUACAO[situacao];
	if (!nome) return { cobra: true, estoque: tipo === 'P', comissao: true };
	const sufixo = tipo === 'P' ? 'PROD' : 'SERV';
	const marca = (coluna) => sn(tr && tr[coluna]);
	return { cobra: marca(`CUSTO_${nome}_${sufixo}`), estoque: tipo === 'P' && marca(`MOV_ESTOQUE_${nome}_PROD`), comissao: marca(`COMIS_${nome}_${sufixo}`) };
}
/** Regras das três situações de uma transação, para a tela explicar o efeito antes de aplicar. Pura. */
function situacoesDaTransacao(tr) {
	const de = (tipo) => Object.fromEntries(Object.keys(COLUNA_SITUACAO).map((s) => [s, regraSituacao(tr, s, tipo)]));
	return { produtos: de('P'), servicos: de('S') };
}
/** Item com o efeito da situação: o que a transação não cobra fica com unitário e desconto zerados, como no desktop. Pura. */
function aplicarSituacao(tr, item, tipo) {
	const regra = regraSituacao(tr, item.situacao, tipo);
	return { ...item, regraSituacao: regra, ...(regra.cobra ? {} : { unitario: 0, desconto: 0 }) };
}
/** Situações diferentes de Aprovado, em texto, para o log de alterações. Pura. */
function descreverSituacoes(produtos, servicos) {
	const de = (lista, rotulo) => (lista || []).filter((i) => i.situacao && i.situacao !== 'A').map((i) => `${rotulo} ${i.numero}: ${SITUACOES[i.situacao]}`);
	return [...de(produtos, 'Item'), ...de(servicos, 'Serviço')].join(' | ');
}

/**
 * Crédito presumido do ICMS digitado no item (NF.pas "Alterar Crédito Presumido"; vai ao grupo gCred da NF-e e ao C197 do
 * SPED). Sem nada preenchido = null. Puras.
 */
function lerCreditoPresumido(v) {
	if (!v || typeof v !== 'object') return null;
	const c = { codigo: texto(v.codigo).toUpperCase(), percentual: arred(num(v.percentual), 2), valor: arred(num(v.valor), 2) };
	return c.codigo || c.percentual || c.valor ? c : null;
}
/** O código tem 8 ou 10 caracteres no leiaute da NF-e (cCredPresumido); o desktop não confere e a SEFAZ recusa a nota. */
function conferirCreditoPresumido(rotulo, c) {
	if (!c) return [];
	const erros = [];
	if (!/^([A-Z0-9]{8}|[A-Z0-9]{10})$/.test(c.codigo)) erros.push(`${rotulo}: o código do benefício do crédito presumido deve ter 8 ou 10 letras e números, sem espaço.`);
	if (c.percentual < 0 || c.percentual > 100) erros.push(`${rotulo}: o percentual do crédito presumido deve ficar entre 0 e 100.`);
	if (!(c.valor > 0)) erros.push(`${rotulo}: informe o valor do crédito presumido.`);
	return erros;
}
const descreverCreditos = (produtos) => (produtos || []).filter((p) => p.creditoPresumido)
	.map((p) => `Item ${p.numero}: ${p.creditoPresumido.codigo}, ${p.creditoPresumido.percentual}%, R$ ${p.creditoPresumido.valor.toFixed(2)}`.replace(/\./g, ',')).join(' | ');
const aprovado = (item) => item.situacao === 'A';
/** Situação do corpo: vazia vale Aprovado; a desconhecida volta como veio, para a conferência recusar. */
const lerSituacao = (v) => texto(v).toUpperCase() || 'A';

/** Frete pela letra do desktop (C, F, T, R, D, S) ou pelo modFrete da NF-e (0-4, 9). Vazio = null. */
function letraFrete(v) {
	if (!informado(v)) return null;
	const t = texto(v).toUpperCase();
	if (['C', 'F', 'T', 'R', 'D', 'S'].includes(t)) return t;
	if (/^\d$/.test(t)) return codigos.letraDoFrete(Number(t));
	return undefined;
}

/** CFOP só com os dígitos (7.127 → 7127). */
const cfopDigitos = (v) => texto(v).replace(/\D/g, '');

/**
 * Lê o corpo da requisição (pura). Aceita os nomes da tela (destinatario.tipo/codigo) e os da nota de entrada
 * (cli_for/codigo_cli_for). Números em texto com vírgula são aceitos.
 */
function normalizar(corpo = {}) {
	const c = corpo || {};
	const dest = c.destinatario && typeof c.destinatario === 'object' ? c.destinatario : {};
	let cliFor = texto(dest.tipo || c.cli_for).toUpperCase();
	let codigoCliFor = inteiro(dest.codigo || c.codigo_cli_for);
	if (!codigoCliFor && inteiro(c.cliente_id)) { cliFor = 'C'; codigoCliFor = inteiro(c.cliente_id); }
	if (!codigoCliFor && inteiro(c.fornecedor_id)) { cliFor = 'F'; codigoCliFor = inteiro(c.fornecedor_id); }
	const transp = c.transporte && typeof c.transporte === 'object' ? c.transporte : {};
	const vol = transp.volumes && typeof transp.volumes === 'object' ? transp.volumes : {};
	const exp = c.exportacao && typeof c.exportacao === 'object' ? c.exportacao : null;
	const moeda = c.moeda && typeof c.moeda === 'object' ? c.moeda : null;
	return {
		filial: inteiro(c.filial || c.empresa_id),
		transacao: inteiro(c.transacao),
		serie: inteiro(c.serie),
		numeroNf: inteiro(c.numero_nf),
		dataEmissao: dataIso(c.data_emissao),
		cliFor: cliFor || 'C',
		codigoCliFor,
		responsavel: inteiro(c.responsavel_financeiro || c.cliente_financeiro),
		setor: inteiro(c.setor || c.setor_id),
		plano: inteiro(c.plano || c.centro_custo),
		depart: inteiro(c.depart || c.centro_custo_id),
		projeto: inteiro(c.projeto || c.id_projeto),
		atividade: inteiro(c.atividade || c.id_atividade),
		forma: inteiro(c.forma_pagamento),
		formaInformada: informado(c.forma_pagamento),
		tabela: inteiro(c.tabela),
		vendedores: Array.isArray(c.vendedores) ? [...new Set(c.vendedores.map(inteiro).filter(Boolean))] : null,
		produtos: (Array.isArray(c.produtos) ? c.produtos : []).map((p, i) => ({
			numero: i + 1,
			produto: inteiro(p && (p.produto || p.produto_id)),
			quantidade: num(p && p.quantidade),
			unitario: num(p && (p.valor_unitario ?? p.unitario)),
			desconto: num(p && (p.desconto ?? p.valor_desconto)),
			cfop: texto(p && p.cfop),
			unidadeId: inteiro(p && (p.unidade_id || p.id_unid_prod)),
			unidade: texto(p && p.unidade),
			setor: inteiro(p && p.setor),
			lotes: p && Array.isArray(p.lotes) ? p.lotes : undefined,
			custo: p && informado(p.custo_unitario) ? num(p.custo_unitario) : null,
			tributos: p && p.tributos && typeof p.tributos === 'object' ? p.tributos : null,
			drawback: texto(p && p.drawback).slice(0, 20),
			creditoPresumido: lerCreditoPresumido(p && p.credito_presumido),
			ibscbs: (p && p.ibscbs) || null,
			rastreabilidade: (p && p.rastreabilidade) || null,
			dadosVeiculo: (p && p.dados_veiculo) || null,
			complemento: texto(p && p.complemento),
			tabela: inteiro(p && p.tabela),
			ordemCompra: texto(p && p.ordem_compra).slice(0, 15),
			codigoCliente: texto(p && p.cod_prod_clie).slice(0, 60),
			situacao: lerSituacao(p && p.situacao),
			origem: p && p.origem && typeof p.origem === 'object' ? { nota: inteiro(p.origem.nota), item: inteiro(p.origem.item) } : null,
		})),
		servicos: (Array.isArray(c.servicos) ? c.servicos : []).map((s, i) => ({
			numero: i + 1,
			servico: inteiro(s && (s.servico || s.servico_id)),
			quantidade: num(s && s.quantidade),
			unitario: num(s && (s.valor_unitario ?? s.unitario)),
			desconto: num(s && (s.desconto ?? s.valor_desconto)),
			complemento: texto(s && s.complemento),
			cfop: texto(s && s.cfop),
			custo: s && informado(s.custo_unitario) ? num(s.custo_unitario) : null,
			tributos: s && s.tributos !== undefined && s.tributos !== null ? s.tributos : null,
			situacao: lerSituacao(s && s.situacao),
		})),
		// ISS retido pelo tomador sai do total da nota e das parcelas (caixa do cabeçalho no desktop, SUBTR_ISSQN; padrão não)
		subtrairIss: c.subtrair_iss_retido === true || texto(c.subtrair_iss_retido).toUpperCase() === 'S',
		descontoGeral: num(c.desconto_geral),
		notaDevolvida: inteiro(c.nota_devolvida || c.nf_devolvida),
		referenciadas: Array.isArray(c.referenciadas) ? [...new Set(c.referenciadas.map((x) => inteiro(x && typeof x === 'object' ? x.nota : x)).filter(Boolean))] : [],
		frete: letraFrete(transp.frete ?? c.frete),
		transportadora: inteiro(transp.transportadora ?? c.transportadora),
		placa: texto(transp.placa).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
		ufPlaca: texto(transp.uf_placa).toUpperCase().slice(0, 2),
		rntc: texto(transp.rntc).slice(0, 20),
		valorFrete: num(transp.valor_frete ?? c.valor_frete),
		valorSeguro: num(transp.valor_seguro ?? c.valor_seguro),
		outrasDespesas: transp.outras_despesas ?? c.valor_outras_despesas,
		composicaoDespesas: c.composicao_despesas,
		volumes: {
			quantidade: num(vol.quantidade), especie: texto(vol.especie).slice(0, 30), marca: texto(vol.marca).slice(0, 30),
			numero: texto(vol.numero).slice(0, 30), pesoBruto: num(vol.peso_bruto), pesoLiquido: num(vol.peso_liquido),
		},
		exportacao: exp ? { localEmbarque: texto(exp.local_embarque).slice(0, 60), ufEmbarque: texto(exp.uf_embarque).toUpperCase().slice(0, 2) } : null,
		moeda: moeda && inteiro(moeda.id) ? { id: inteiro(moeda.id), indice: num(moeda.indice) } : null,
		adicional: num(c.adicional_financeiro),
		parcelas: Array.isArray(c.parcelas) ? c.parcelas.map((p, i) => ({
			parcela: inteiro(p && p.parcela) || i + 1,
			valor: arred(num(p && p.valor)),
			vencimento: dataIso(p && p.vencimento),
			tipo: inteiro(p && (p.tipo_recebimento || p.tipo_pagamento)),
			rateio: p && Array.isArray(p.rateio) ? p.rateio : null,
		})) : null,
		historicos: lerHistoricos(c.historico_parcelas),
		observacoes: texto(c.observacoes),
		dadosAdicionais: texto(c.dados_adicionais),
		consumidorFinal: ['S', 'N'].includes(texto(c.consumidor_final).toUpperCase()) ? texto(c.consumidor_final).toUpperCase() : '',
		presenca: informado(c.presenca) ? inteiro(c.presenca) : null,
		liberarCredito: !!c.liberar_credito,
	};
}

/** Tipo da transação aceito pela nota manual (V, O, D, L) ou mensagem do motivo. Pura. */
function conferirTransacao(tr, { notaDebito = false } = {}) {
	const erros = [];
	const nome = `${tr.CODIGO} - ${texto(tr.NOME)}`;
	if (texto(tr.ENT_SAI).toUpperCase() !== 'S') erros.push(`A transação ${nome} não é de saída.`);
	if (texto(tr.ATIVA).toUpperCase() === 'N') erros.push(`A transação ${nome} está inativa.`);
	const tipo = texto(tr.TIPO).toUpperCase();
	if (!TIPOS[tipo]) {
		erros.push(`A transação ${nome} é de um tipo que a nota de saída manual ainda não faz (só venda, outras saídas, devolução e complementar; transferência e permuta ficam para depois).`);
	}
	// A nota de débito de pagamento antecipado já sai do pedido (pela tela das antecipações)
	if (texto(tr.INTEGRACAO).toUpperCase() === 'O' && !notaDebito) {
		erros.push(`A transação ${nome} exige pedido (integração obrigatória): fature pelos pedidos de venda. Em Vendas > Pedidos, marque os pedidos do cliente na grid e use Faturar (vários pedidos vão na mesma nota).`);
	}
	return erros;
}

/** Total que vai para as parcelas conforme transacoes.TOTAL_NF (P = só produtos, S = só serviços), como GeraParcelas. */
function totalDasParcelas(totalNota, { totalNf, produtosLiquido = 0, servicosLiquido = 0 }) {
	const t = texto(totalNf).toUpperCase();
	if (t === 'P') return arred(totalNota - servicosLiquido);
	if (t === 'S') return arred(totalNota - produtosLiquido);
	return arred(totalNota);
}

/**
 * Parcelas pela forma de pagamento (GeraParcelas do desktop, modo "dias"): 1ª em data base + DIAS_ENTRADA, as demais a
 * cada INTERVALO dias; valores pela "Cobrança do frete" da empresa (núcleo comum). Pura.
 * @param {object} p { total, forma: { NUM_PARCELAS, INTERVALO, DIAS_ENTRADA }, base (ISO), cobrancaFrete, extras, tipo }
 */
function parcelasDaForma({ total, forma, base, cobrancaFrete = 0, extras = {}, tipo = 0 }) {
	const n = Math.max(1, inteiro(forma && forma.NUM_PARCELAS));
	const entrada = inteiro(forma && forma.DIAS_ENTRADA);
	const intervalo = inteiro(forma && forma.INTERVALO);
	const valores = regrasSaida.repartir(total, n, { cobrancaFrete, extras });
	return valores.map((valor, i) => ({
		parcela: i + 1, valor, vencimento: regrasSaida.somarDias(base, entrada + intervalo * i), tipo,
	}));
}

/**
 * Histórico das parcelas (historico_parcelas do corpo): { todas: texto, "1": texto, ... }. O da parcela prevalece sobre o de
 * todas; sem nenhum, o título fica com as observações da nota. Fica fora de parcelas[] para valer também nas parcelas da
 * forma de pagamento, sem virarem digitadas (031.19). Pura.
 */
const TAMANHO_HISTORICO = 500;
function lerHistoricos(v) {
	const r = {};
	if (!v || typeof v !== 'object' || Array.isArray(v)) return r;
	for (const [k, t] of Object.entries(v)) if ((k === 'todas' || /^[1-9]\d{0,2}$/.test(k)) && texto(t)) r[k] = paraLatin1(texto(t)).slice(0, TAMANHO_HISTORICO);
	return r;
}
const historicoDaParcela = (historicos, parcela) => (historicos && (historicos[parcela] || historicos.todas)) || '';

/** As parcelas informadas mudam vencimento ou valor das geradas pela forma? Pura. */
function parcelasAlteradas(informadas, geradas) {
	if (informadas.length !== geradas.length) return true;
	return informadas.some((p, i) => p.vencimento !== geradas[i].vencimento || Math.abs(p.valor - geradas[i].valor) > 0.004);
}

/** Desconto geral rateado pelo bruto de cada item (o último com valor leva a diferença). Devolve o desconto extra por item. Pura. */
function ratearDesconto(desconto, brutos) {
	const total = brutos.reduce((s, v) => s + v, 0);
	const d = arred(desconto);
	if (!(d > 0) || !(total > 0)) return brutos.map(() => 0);
	const partes = brutos.map((v) => arred((d * v) / total));
	// A sobra de centavos nunca vai para um item sem valor (ex.: cortesia que a transação não cobra)
	const ultimo = brutos.reduce((achado, v, i) => (v > 0 ? i : achado), 0);
	partes[ultimo] = arred(d - partes.reduce((s, v, i) => (i === ultimo ? s : s + v), 0));
	return partes;
}

/**
 * Transporte e volumes (NF.pas l. 28880-28930): com TRANSPORTADOR_VENDA_OBRIGATORIO, frete e transportadora; frete
 * por conta de terceiros sem transportadora; volumes preenchidos exigem a quantidade. Pura.
 */
function conferirTransporte(n, { transportadorObrigatorio = false } = {}) {
	const erros = [];
	if (n.frete === undefined) erros.push('Modalidade do frete inválida (use C, F, T, R, D ou S, ou o código da NF-e 0-4 e 9).');
	if (transportadorObrigatorio) {
		if (!n.frete || n.frete === 'S') erros.push('Informe a modalidade do frete e a transportadora (Parâmetros do sistema: transportador obrigatório na venda).');
		else if (!n.transportadora) erros.push('Informe a transportadora (Parâmetros do sistema: transportador obrigatório na venda).');
	}
	if (n.transportadora && !n.frete) erros.push('Há transportadora: informe a modalidade do frete.');
	const v = n.volumes;
	if (!(v.quantidade > 0) && (v.especie || v.marca || v.numero || v.pesoBruto > 0 || v.pesoLiquido > 0)) {
		erros.push('A quantidade de volumes tem de ser maior que zero (ou deixe em branco todos os campos dos volumes).');
	}
	if (v.quantidade < 0 || v.pesoBruto < 0 || v.pesoLiquido < 0) erros.push('Volumes e pesos não podem ser negativos.');
	if (n.valorFrete < 0 || n.valorSeguro < 0) erros.push('Frete e seguro não podem ser negativos.');
	if (n.placa && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(n.placa)) erros.push(`Placa do veículo inválida: ${n.placa}.`);
	return erros;
}

/** Exportação (destinatário com UF EX): local e UF de embarque obrigatórios (NF.pas l. 29393). Pura. */
function conferirExportacao(n, { exportacao, ufs = null }) {
	const erros = [];
	if (!exportacao) {
		if (n.exportacao && (n.exportacao.localEmbarque || n.exportacao.ufEmbarque)) erros.push('Local e UF de embarque só valem na exportação (destinatário do exterior, UF EX).');
		if (n.produtos.some((p) => p.drawback)) erros.push('O drawback só vale na exportação (destinatário do exterior, UF EX).');
		return erros;
	}
	const e = n.exportacao || {};
	if (!e.localEmbarque) erros.push('Exportação: informe o local de embarque.');
	if (!e.ufEmbarque) erros.push('Exportação: informe a UF de embarque.');
	else if (ufs && !ufs.includes(e.ufEmbarque)) erros.push(`Exportação: UF de embarque inválida: ${e.ufEmbarque}.`);
	else if (e.ufEmbarque === 'EX') erros.push('Exportação: a UF de embarque é a do porto ou aeroporto no Brasil (não EX).');
	return erros;
}

/** Drawback só nos itens com CFOP 7.127 ou 7.211 (o CFOP final, depois do cálculo). Pura. */
function conferirDrawback(itens) {
	return itens.filter((i) => i.drawback && !CFOPS_DRAWBACK.includes(cfopDigitos(i.cfop)))
		.map((i) => `Item ${i.numero}: o drawback só vale nos CFOPs 7.127 e 7.211 (o item ficou com o CFOP ${texto(i.cfop) || 'vazio'}).`);
}

/**
 * Vendedor inicial da nota como o desktop (NF.pas l. 13476-13500, Parâmetros do sistema "Vendedor principal"):
 * L = o usuário; V = nenhum; C/O (ou vazio) = o do cliente, senão o usuário. Pura.
 */
function vendedorInicial({ parametro, vendedorCliente, usuario }) {
	const p = texto(parametro).toUpperCase();
	if (p === 'L') return inteiro(usuario);
	if (p === 'V') return 0;
	return inteiro(vendedorCliente) || inteiro(usuario);
}

/**
 * Parcelas a receber sem tipo de recebimento (o título exige o tipo: chave estrangeira de ct_receb em tip_rece). O tipo vem
 * da parcela digitada ou do tipo de recebimento padrão do cliente; sem nenhum dos dois, a nota não é gravada (422).
 */
function parcelasSemTipo(parcelas, receber) {
	if (!receber) return [];
	return (parcelas || []).filter((p) => !(Number(p.tipo) > 0)).map((p, i) => `Parcela ${p.parcela || i + 1} sem tipo de recebimento: o cliente não tem tipo de recebimento padrão, escolha o tipo em Editar parcelas.`);
}

/** Quantas comissões a nota gerou (sem as de base zero, que o Gerenciador não lista; os valores
 * ficam lá, com as permissões deles). Pura. */
function contarComissoes(resultado) {
	return ((resultado && resultado.notas) || []).filter((n) => n.situacao === 'gerada').reduce((s, n) => s + (n.pagamentos || []).filter((p) => Math.abs(num(p.base)) > 0.01).length, 0);
}

/** IBS/CBS digitado (ibscbs_digitado.ler) em texto: "IBS/CBS CST 000, classificação 000001, IBS estadual 0,1%, ...". Pura. */
function textoIbsCbs(d) {
	const v = (x) => `${String(x).replace('.', ',')}%`;
	const t = (nome, sufixo) => `${nome} ${v(d[`aliquota${sufixo}`])}${d[`reducaoAliquota${sufixo}`] ? ` com redução de ${v(d[`reducaoAliquota${sufixo}`])}` : ''}${d[`diferimento${sufixo}`] ? ` e diferimento de ${v(d[`diferimento${sufixo}`])}` : ''}`;
	return `IBS/CBS CST ${d.situacaoTributaria}, classificação ${d.classificacaoTributariaCodigo}, ${t('IBS estadual', 'IbsEstadual')}, ${t('IBS municipal', 'IbsMunicipal')}, ${t('CBS', 'Cbs')}${d.situacaoTributariaRegular ? `, tributação regular CST ${d.situacaoTributariaRegular} e classificação ${d.classificacaoTributariaRegularCodigo}` : ''}`;
}
const descreverIbsCbs = (produtos) => (produtos || []).filter((p) => p.ibscbsDigitado).map((p) => `Item ${p.numero}: ${textoIbsCbs(p.ibscbsDigitado)}`).join(' | ');

/** Impostos digitados nos serviços, em texto, para o log de alterações. Pura. */
function descreverTributosServicos(servicos) {
	const v = (x) => `${String(x).replace('.', ',')}%`;
	return (servicos || []).filter((s) => s.tributosDigitados).map((s) => {
		const { iss, cofins, ibscbs } = s.tributosDigitados;
		return `Serviço ${s.numero}: ${[
			iss && `ISS ${v(iss.aliquota)}${iss.percentualBase ? ` sobre ${v(iss.percentualBase)}` : ''}${iss.reter ? ' retido' : ''}`,
			cofins && `PIS ${cofins.cstPis} ${v(cofins.aliquotaPis)}, COFINS ${cofins.cstCofins} ${v(cofins.aliquotaCofins)}, CSLL ${v(cofins.aliquotaCsll)}${cofins.reterValor ? ' retidos' : ''}`,
			ibscbs && textoIbsCbs(ibscbs),
		].filter(Boolean).join('; ')}`;
	}).join(' | ');
}

module.exports = {
	SITUACOES, regraSituacao, situacoesDaTransacao, aplicarSituacao, descreverSituacoes, aprovado, conferirCreditoPresumido, descreverCreditos, contarComissoes,
	lerHistoricos, historicoDaParcela,
	parcelasSemTipo, descreverTributosServicos, descreverIbsCbs,
	TIPOS, GERA_CREDITO, CFOPS_DRAWBACK, PERMISSOES, num, inteiro, texto, sn, arred, dataIso, informado, cfopDigitos,
	normalizar, conferirTransacao, totalDasParcelas, parcelasDaForma, parcelasAlteradas, ratearDesconto,
	conferirTransporte, conferirExportacao, conferirDrawback, vendedorInicial, letraFrete,
};
