const { cpfCnpj, chaveValida, modeloDaChave } = require('../mdfe_cadastro/regras');
const { unidadeDaCarga } = require('../../fiscal/sysnf/cte_payload');
const t = require('./tabelas');

/*
 * Regras puras do cadastro de CT-e (sem banco): normaliza o corpo da tela e lista todos os problemas de uma vez, com as
 * validações do btnGravarClick do desktop (u_cadastroCTE.pas) e as que a emissão precisa para não ser rejeitada.
 *
 * Diferente do desktop (correções):
 *   - o código do tomador sai da parte escolhida (o desktop deixava o código de um e o papel de outro ao importar a nota);
 *   - chave da NF-e com dígito verificador e modelo 55 conferidos, sem repetição;
 *   - unidade da carga convertida para as do CT-e quando a sigla é conhecida; nas demais o usuário escolhe;
 *   - CST só os do leiaute 4.00 (sem o 45); redução da base gravada, porque o CST 20 a exige.
 */

const texto = (v, max) => {
	const s = String(v ?? '').replace(/\s+/g, ' ').trim();
	return max ? s.slice(0, max) : s;
};
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
/** Número da tela: aceita 1234.5, "1.234,50" e "1234.5"; vazio é 0; inválido é NaN. */
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	if (typeof v === 'number') return v;
	const s = String(v).trim();
	return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
};
const arred = (v, casas = 2) => { const f = 10 ** casas; return Math.round((Number(v) || 0) * f + Number.EPSILON * f) / f; };
const inteiro = (v) => (/^\d{1,10}$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sim = (v) => v === true || v === 1 || ['S', 's', '1', 'true'].includes(v);
const dataIso = (v) => {
	const s = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s) ? s : '';
};
const lista = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const rs = (v) => arred(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Primeiro dígito do CFOP: 5 mesma UF, 6 outra UF, 7 exterior. */
function prefixoCfop(ufInicio, ufFim) {
	if (ufInicio === 'EX' || ufFim === 'EX') return '7';
	return ufInicio === ufFim ? '5' : '6';
}
/** DOMINIO das regras de CFOP: E mesma UF, I outra UF, N exterior. */
const dominioCfop = (ufInicio, ufFim) => ({ 5: 'E', 6: 'I', 7: 'N' })[prefixoCfop(ufInicio, ufFim)];
/** 5932/6932 são da prestação iniciada em UF diferente da do emitente. */
const cfopForaDaUf = (cfop) => /^[56]932$/.test(digitos(cfop));

/** Indicador de IE pelo cadastro do cliente, como o desktop. */
function contribuinteSugerido({ contrib, ie } = {}) {
	if (texto(contrib).toUpperCase() === 'S') return '1';
	return /^isent/i.test(texto(ie)) ? '2' : '9';
}

/** Tomador e modalidade a partir do frete da nota do SAX (cad_nf.FRETE). */
function tomadorDoFrete(frete) {
	const f = texto(frete).toUpperCase();
	if (['C', 'R'].includes(f)) return '0';
	return f === 'T' ? '4' : '3';
}
/** modFrete do XML da NF-e → { tomador, frete }. */
function freteDoXml(modFrete) {
	return ({
		0: { tomador: '0', frete: 'C' }, 1: { tomador: '3', frete: 'F' }, 2: { tomador: '4', frete: 'T' }, 3: { tomador: '0', frete: 'R' },
		4: { tomador: '3', frete: 'D' }, 9: { tomador: '3', frete: 'S' },
	})[texto(modFrete)] || { tomador: '3', frete: 'S' };
}

/** Soma as quantidades por unidade e medida; a sigla sem equivalência fica como veio, para o usuário escolher. */
function agruparCarga(itens) {
	const mapa = new Map();
	for (const i of itens) {
		const unidade = unidadeDaCarga(i.unidade);
		const original = texto(i.unidade, 20).toUpperCase();
		const medida = texto(i.tipo_medida, 20).toUpperCase() || (['KG', 'TON'].includes(unidade) ? 'PESO BRUTO' : 'QUANTIDADE');
		const chave = `${unidade || original}|${medida}`;
		const atual = mapa.get(chave) || { quantidade: 0, unidade: unidade || '', unidade_original: original, tipo_medida: medida };
		atual.quantidade = arred(atual.quantidade + (numero(i.quantidade) || 0), 4);
		mapa.set(chave, atual);
	}
	return [...mapa.values()].filter((x) => x.quantidade > 0);
}

const local = (v) => ({ uf: texto(v && v.uf).toUpperCase(), municipio: inteiro(v && v.municipio) });

/** Corpo da tela → dados prontos para conferir no banco. Devolve { dados, problemas }. */
function normalizar(body = {}) {
	const p = [];
	const exigir = (condicao, mensagem) => { if (!condicao) p.push(mensagem); };
	const valorDe = (v, rotulo, max = 9999999999999.99) => {
		const n = numero(v);
		if (!Number.isFinite(n) || n < 0 || n > max) { p.push(`${rotulo}: valor inválido.`); return 0; }
		return n;
	};
	const tom = body.tomador || {};
	const imp = body.impostos || {};
	const carga = body.carga || {};
	const forma = body.forma || {};

	const tipo = texto(body.tipo) || '0';
	// O complemento só leva valores e impostos: carga, documentos e RNTRC são do CT-e complementado
	const complemento = tipo === '1';
	const d = {
		tipo, servico: texto(body.servico) || '0', referencia: ['1', '3'].includes(tipo) ? inteiro(body.referencia) : 0,
		observacao_substituicao: tipo === '3' ? texto(body.observacao_substituicao) : '',
		filial: inteiro(body.filial), transacao: inteiro(body.transacao), serie: inteiro(body.serie), numero: inteiro(body.numero),
		data_emissao: dataIso(body.data_emissao), data_saida: dataIso(body.data_saida), data_previsao: dataIso(body.data_previsao),
		vendedor: inteiro(body.vendedor), cfop: digitos(body.cfop),
		envio: local(body.envio), inicio: local(body.inicio), fim: local(body.fim),
		remetente: inteiro(body.remetente), destinatario: inteiro(body.destinatario), expedidor: inteiro(body.expedidor), recebedor: inteiro(body.recebedor),
		tomador: { papel: texto(tom.papel), cliente: texto(tom.papel) === '4' ? inteiro(tom.cliente) : 0, contribuinte: texto(tom.contribuinte) },
		retira: body.retira === undefined ? true : sim(body.retira), frete: texto(body.modalidade_frete).toUpperCase() || 'S',
		rntrc: digitos(body.rntrc), observacoes: texto(body.observacoes), motorista: inteiro(body.motorista), veiculo: inteiro(body.veiculo),
		importou_xml: sim(body.importou_xml), plano: inteiro(body.plano),
		forma: { parcelas: inteiro(forma.parcelas), dias_primeira: inteiro(forma.dias_primeira), intervalo: inteiro(forma.intervalo) },
	};

	exigir(t.TIPOS_CTE[tipo], 'Escolha o tipo do CT-e: normal, complemento de valores ou substituição.');
	exigir(t.TIPOS_SERVICO[d.servico], 'Escolha o tipo de serviço: normal, subcontratação, redespacho ou redespacho intermediário.');
	if (complemento) exigir(d.referencia, 'Escolha o CT-e que está sendo complementado.');
	if (tipo === '3') {
		exigir(d.referencia, 'Escolha o CT-e que está sendo substituído.');
		exigir(d.observacao_substituicao && !/(em virtude de|\.\.\.)$/i.test(d.observacao_substituicao), 'Escreva o motivo da substituição no fim da observação da substituição.');
		exigir(d.observacao_substituicao.length <= t.LIMITES.observacao_substituicao, `A observação da substituição passa de ${t.LIMITES.observacao_substituicao} caracteres.`);
	}
	exigir(d.filial, 'Escolha a empresa.');
	exigir(d.transacao, 'Escolha a transação.');
	exigir(d.serie, 'Escolha a série.');
	exigir(d.data_emissao, 'Informe a data de emissão.');
	exigir(d.data_saida, 'Informe a data de saída.');
	if (d.data_previsao && d.data_emissao) exigir(d.data_previsao >= d.data_emissao, 'A previsão de entrega é anterior à emissão.');
	exigir(d.vendedor, 'Escolha o vendedor.');
	for (const [campo, nome] of [['envio', 'de envio'], ['inicio', 'de início da prestação'], ['fim', 'de término da prestação']]) {
		exigir(t.UFS.includes(d[campo].uf), `Escolha a UF ${nome}.`);
		exigir(d[campo].municipio, `Escolha a cidade ${nome}.`);
	}
	exigir(d.cfop.length === 4, 'Escolha o CFOP.');
	if (d.cfop.length === 4 && t.UFS.includes(d.inicio.uf) && t.UFS.includes(d.fim.uf)) {
		const prefixo = prefixoCfop(d.inicio.uf, d.fim.uf);
		exigir(d.cfop[0] === prefixo, `O CFOP ${d.cfop[0]}.${d.cfop.slice(1)} não combina com a prestação de ${d.inicio.uf} para ${d.fim.uf}: use um CFOP iniciado por ${prefixo}.`);
	}
	exigir(d.remetente, 'Escolha o remetente.');
	exigir(d.destinatario, 'Escolha o destinatário.');
	exigir(t.TOMADORES[d.tomador.papel], 'Escolha quem é o tomador do serviço.');
	if (d.tomador.papel === '1') exigir(d.expedidor, 'O tomador é o expedidor: escolha o expedidor.');
	if (d.tomador.papel === '2') exigir(d.recebedor, 'O tomador é o recebedor: escolha o recebedor.');
	if (d.tomador.papel === '4') exigir(d.tomador.cliente, 'O tomador é "Outros": escolha o cliente que paga o frete.');
	exigir(t.CONTRIBUINTES[d.tomador.contribuinte], 'Informe se o tomador é contribuinte do ICMS.');
	exigir(t.FRETES[d.frete], 'Modalidade do frete inválida.');
	exigir(complemento || (d.rntrc.length === 8 && !/^0+$/.test(d.rntrc)), 'Informe o RNTRC com 8 dígitos.');
	exigir(d.observacoes.length <= t.LIMITES.observacoes, `As observações passam de ${t.LIMITES.observacoes} caracteres.`);

	// Componentes do valor da prestação
	d.servicos = lista(body.servicos).map((s, i) => ({
		servico: inteiro(s.servico), descricao: texto(s.descricao, 50), valor: arred(valorDe(s.valor, `Valor do serviço ${i + 1}`)),
	}));
	d.servicos.forEach((s, i) => {
		exigir(s.descricao || s.servico, `Informe a descrição do serviço ${i + 1}.`);
		exigir(s.valor > 0, `Informe o valor do serviço ${i + 1}${s.descricao ? ` (${s.descricao})` : ''}.`);
	});
	exigir(complemento || d.servicos.length, 'Inclua ao menos um serviço (componente do valor do frete).');
	exigir(d.servicos.length <= t.LIMITES.servicos, `São aceitos até ${t.LIMITES.servicos} serviços.`);
	d.total = arred(d.servicos.reduce((s, x) => s + x.valor, 0));

	// Documentos transportados
	const vistos = new Set();
	const anterior = t.COM_ANTERIOR.includes(d.servico);
	d.documentos = (complemento ? [] : lista(body.documentos)).map((x) => {
		const e = x.emissor || {};
		const chave = digitos(x.chave);
		return {
			nota: inteiro(x.nota), tipo: texto(x.tipo).toUpperCase() || 'NFE', chave, numero: texto(x.numero, 10), data_emissao: dataIso(x.data_emissao),
			total: arred(valorDe(x.total, 'Total do documento', 99999999.99)),
			emissor: { nome: texto(e.nome, 100), cnpj: digitos(e.cnpj).slice(0, 14), ie: texto(e.ie, 20), uf: texto(e.uf, 2).toUpperCase() },
		};
	});
	d.documentos.forEach((x, i) => {
		const rotulo = `documento ${x.numero || i + 1}`;
		if (!t.DOCUMENTOS[x.tipo]) { p.push(`Tipo do ${rotulo} inválido.`); return; }
		if (x.tipo === 'NFE' && !x.nota) {
			if (!chaveValida(x.chave)) p.push(`A chave de acesso do ${rotulo} é inválida.`);
			else if (modeloDaChave(x.chave) !== '55') p.push(`A chave do ${rotulo} não é de NF-e (modelo 55).`);
		}
		if (x.tipo === 'CTE') {
			if (!chaveValida(x.chave)) p.push(`Informe a chave de acesso do CT-e anterior ${x.numero || i + 1}.`);
			else if (modeloDaChave(x.chave) !== '57') p.push(`A chave do CT-e anterior ${x.numero || i + 1} não é de CT-e (modelo 57).`);
			else x.emissor.cnpj = x.chave.slice(6, 20); // a SEFAZ exige que o emissor seja o da chave (733)
			exigir(anterior, `O ${rotulo} é um CT-e anterior, que não entra no serviço normal: escolha subcontratação ou redespacho.`);
		} else exigir(d.servico !== '3', `O ${rotulo} não entra no redespacho intermediário, que leva só os CT-e anteriores.`);
		if (x.tipo === 'OUT') exigir(x.numero, `Informe o número do ${rotulo}.`);
		const id = x.nota && x.tipo === 'NFE' ? `n${x.nota}` : x.chave ? `c${x.chave}` : '';
		if (id && vistos.has(id)) p.push(`O ${rotulo} está repetido.`);
		vistos.add(id);
		if (x.emissor.cnpj && !cpfCnpj(x.emissor.cnpj)) p.push(`O CNPJ/CPF do emissor do ${rotulo} é inválido.`);
	});
	if (anterior && !complemento) exigir(d.documentos.some((x) => x.tipo === 'CTE'), 'Inclua o CT-e anterior, da transportadora que contratou o serviço.');
	else exigir(complemento || d.documentos.length, 'Inclua ao menos um documento transportado (NF-e ou outro).');
	exigir(d.documentos.length <= t.LIMITES.documentos, `São aceitos até ${t.LIMITES.documentos} documentos.`);

	// Carga
	d.carga = complemento ? { valor: 0, produto: '', outras: '', itens: [] } : {
		valor: arred(valorDe(carga.valor, 'Valor da carga')), produto: texto(carga.produto, t.LIMITES.produto), outras: texto(carga.outras, t.LIMITES.outras),
		itens: lista(carga.itens).map((x, i) => ({
			quantidade: arred(valorDe(x.quantidade, `Quantidade da carga ${i + 1}`, 999999.9999), 4), unidade: unidadeDaCarga(x.unidade), original: texto(x.unidade || x.unidade_original),
			tipo_medida: texto(x.tipo_medida, 20) || 'QUANTIDADE',
		})),
	};
	if (!complemento) {
		exigir(d.carga.valor > 0, 'Informe o valor total da carga.');
		exigir(d.carga.produto, 'Informe o produto predominante.');
		exigir(d.carga.itens.length, 'Inclua ao menos uma quantidade da carga (peso, volumes...).');
	}
	exigir(d.carga.itens.length <= t.LIMITES.carga, `São aceitas até ${t.LIMITES.carga} quantidades da carga.`);
	d.carga.itens.forEach((x, i) => {
		exigir(x.quantidade > 0, `Informe a quantidade ${i + 1} da carga.`);
		exigir(x.unidade, `Escolha a unidade da quantidade ${i + 1} da carga${x.original ? ` ("${x.original}" não é aceita no CT-e)` : ''}.`);
	});

	// Impostos digitados (valem quando o cálculo pela regra está desligado ou nenhuma regra serve)
	const icms = imp.icms || {};
	const pc = imp.pis_cofins || {};
	d.impostos = {
		calcular: sim(imp.calcular),
		icms: {
			cst: icms.cst === undefined || icms.cst === '' || icms.cst === null ? null : Number(icms.cst), base: valorDe(icms.base, 'Base do ICMS'),
			aliquota: valorDe(icms.aliquota, 'Alíquota do ICMS', 100), reducao: valorDe(icms.reducao, 'Redução da base do ICMS', 100), beneficio: texto(icms.beneficio, 10),
		},
		pis_cofins: {
			base: valorDe(pc.base, 'Base do PIS/COFINS'), aliq_pis: valorDe(pc.aliq_pis, 'Alíquota do PIS', 100), aliq_cofins: valorDe(pc.aliq_cofins, 'Alíquota da COFINS', 100),
		},
	};

	if (complemento && !(d.total > 0)) {
		exigir(!d.impostos.calcular && (d.impostos.icms.base > 0 || d.impostos.pis_cofins.base > 0),
			'Informe o valor do frete a complementar ou, no complemento só de imposto, desligue as regras de imposto e digite a base.');
	}

	d.parcelas = (complemento && !(d.total > 0) ? [] : lista(body.parcelas)).map((x, i) => ({
		parcela: i + 1, valor: arred(valorDe(x.valor, `Valor da parcela ${i + 1}`, 99999999.99)), vencimento: dataIso(x.vencimento), tipo: inteiro(x.tipo),
	}));
	exigir(d.parcelas.length <= t.LIMITES.parcelas, `São aceitas até ${t.LIMITES.parcelas} parcelas.`);
	return { dados: d, problemas: p };
}

/** Parcelas quando a transação gera financeiro. Pura. */
function conferirParcelas(d) {
	const p = [];
	if (d.tipo === '1' && !(d.total > 0)) return []; // complemento só de imposto não cobra frete
	if (!d.parcelas.length) return ['A transação gera financeiro: informe as parcelas do frete.'];
	d.parcelas.forEach((x) => {
		if (!(x.valor > 0)) p.push(`Informe o valor da parcela ${x.parcela}.`);
		if (!x.vencimento) p.push(`Informe o vencimento da parcela ${x.parcela}.`);
		else if (x.vencimento < d.data_emissao) p.push(`O vencimento da parcela ${x.parcela} é anterior à emissão.`);
		if (!x.tipo) p.push(`Escolha o tipo de recebimento da parcela ${x.parcela}.`);
	});
	const soma = arred(d.parcelas.reduce((s, x) => s + x.valor, 0));
	if (Math.abs(soma - d.total) > 0.009) p.push(`A soma das parcelas (R$ ${rs(soma)}) é diferente do total do frete (R$ ${rs(d.total)}).`);
	return p;
}

/** Prazo médio em dias (média simples dos vencimentos), como o desktop. */
function prazoMedio(emissao, parcelas) {
	if (!parcelas.length) return 0;
	const dias = parcelas.map((x) => (Date.parse(`${x.vencimento}T00:00:00Z`) - Date.parse(`${emissao}T00:00:00Z`)) / 86400000);
	return arred(dias.reduce((s, x) => s + x, 0) / dias.length);
}

/** Por que o CT-e não pode ser alterado ('' = pode). titulos: cte_cancelado.titulosDoCte. */
function motivoBloqueio(cte, titulos = []) {
	if (cte.CANCELADA === 'S' || cte.SITUACAO_CTE === 'C') return 'O CT-e está cancelado.';
	if (!t.EDITAVEIS.includes(cte.SITUACAO_CTE)) {
		return ({ A: 'O CT-e já foi autorizado pela SEFAZ: use a carta de correção ou o cancelamento.', D: 'O CT-e foi denegado pela SEFAZ.' })[cte.SITUACAO_CTE]
			|| 'O CT-e foi transmitido e aguarda o retorno da SEFAZ: consulte a situação antes de alterar.';
	}
	if (!t.TIPOS_CTE[cte.TIPO_CTE] || !t.TIPOS_SERVICO[cte.TIPO_SERV] || String(cte.TIPO_MODAL) !== '1') {
		return 'O CT-e de anulação, de outro modal ou vinculado a multimodal não é alterado no MaestriaTech. Altere este pelo MaestriaTech desktop.';
	}
	const impedem = titulos.filter((x) => x.impede);
	if (impedem.length) {
		return `O financeiro do CT-e impede a alteração: ${impedem.map((x) => `o título ${x.codigo} (parcela ${x.parcela}) ${x.impede}`).join('; ')}. Estorne a baixa ou cancele o boleto antes.`;
	}
	return '';
}

module.exports = {
	texto, digitos, numero, arred, inteiro, dataIso, prefixoCfop, dominioCfop, cfopForaDaUf, contribuinteSugerido, tomadorDoFrete, freteDoXml, agruparCarga,
	normalizar, conferirParcelas, prazoMedio, motivoBloqueio,
};
