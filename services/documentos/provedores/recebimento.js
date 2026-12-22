const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { dataExtenso } = require('../formatar');
const venda = require('./venda');
const livroFiscal = require('./livro_fiscal');

/*
 * Modelos de documentos: dados do "Recibo de recebimento" (Financeiro > Recebimentos > Mais ações > Cobrança > Recibo
 * personalizado). Substitui o relatório FR3 escolhido na empresa no SAX desktop (CODIGO_RECIBO_RECEBIMENTO), que a web não
 * lê: o modelo é feito no editor (Parâmetros > Modelos de documentos). Os títulos e as formas de pagamento vêm do
 * comprovante da baixa (services/financeiro/baixa/comprovante.js), já com a visibilidade do usuário.
 */

const TIPO = 'recibo_recebimento';
const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const t = (v) => String(v ?? '').replace(/\0/g, '').trim();
const juntar = (partes, sep = ', ') => partes.map(t).filter(Boolean).join(sep);
const telefone = (v) => (/^[\s()0-]*$/.test(t(v)) ? '' : t(v));
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

async function cliente(codigo) {
	const [c] = await consultar(`SELECT CODIGO, NOME, APELIDO, CPF, RG, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP, TELEFONE_COM, TELEFONE_RES, CELULAR, EMAIL
		FROM ${P()}_publico.cad_clie WHERE CODIGO = :codigo`, { codigo });
	if (!c) return {};
	return {
		codigo: c.CODIGO, nome: t(c.NOME) || t(c.APELIDO), apelido: t(c.APELIDO), documento: t(c.CPF), rg_ie: t(c.RG),
		endereco: juntar([juntar([c.ENDERECO, c.NUMERO]), c.COMPLEMENTO], ' - '), logradouro: t(c.ENDERECO), numero: t(c.NUMERO), complemento: t(c.COMPLEMENTO),
		bairro: t(c.BAIRRO), cidade: t(c.CIDADE), uf: t(c.ESTADO), cidade_uf: juntar([c.CIDADE, c.ESTADO], '/'), cep: t(c.CEP),
		telefone: telefone(c.TELEFONE_COM), telefone_residencial: telefone(c.TELEFONE_RES), celular: telefone(c.CELULAR), email: t(c.EMAIL),
	};
}

/** { empresa, cliente, recebimento, titulos, formas, assinaturas } a partir do comprovante. */
function montarDados({ empresa, pessoa, comprovante: c }) {
	const moeda = (v) => `R$ ${r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
	const localData = [t(empresa.cidade), dataExtenso(c.data || hoje())].filter(Boolean).join(', ');
	return {
		empresa, cliente: pessoa,
		recebimento: {
			codigo: c.codigo, baixa: c.cod_baixa || '', data: c.data || '', caixa: c.caixa || '',
			quantidade: c.titulos.length, documentos: c.titulos.map((x) => juntar([x.documento || x.codigo, x.parcela], '/')).join(', '),
			valor: c.totais.valor, acrescimos: c.totais.juros, desconto: c.totais.desconto, valor_pago: c.totais.pago,
			formas: c.formas.map((f) => (f.valor === null ? f.forma : `${f.forma} ${moeda(f.valor)}`)).join(', ') + (c.troco > 0 ? ` (troco ${moeda(c.troco)})` : ''),
			troco: c.troco, credito_gerado: c.credito_gerado,
			em_aberto_quantidade: c.em_aberto.quantidade, em_aberto_valor: c.em_aberto.valor,
			historico: c.titulos.length ? c.titulos[0].historico : '', local_data: localData,
		},
		titulos: c.titulos.map((x) => ({
			codigo: x.codigo, documento: x.documento, parcela: x.parcela, emissao: x.emissao, vencimento: x.vencimento, valor: x.valor,
			juros: x.juros, multa: x.multa, acrescimos: r2(x.juros + x.multa + x.acrescimo), desconto: x.desconto, valor_pago: x.valor_pago, historico: x.historico,
		})),
		formas: c.formas.map((f) => ({ nome: f.forma, valor: f.valor === null ? '' : f.valor, detalhe: f.detalhe })),
		em_aberto: c.em_aberto.titulos,
		assinaturas: { local_data: localData },
	};
}

async function dados(comprovante) {
	const [empresa, pessoa] = await Promise.all([venda.empresa(comprovante.filial), cliente(comprovante.cliente)]);
	return montarDados({ empresa, pessoa, comprovante });
}

/** Dados de exemplo para a prévia do editor. */
async function ficticio(req, filial) {
	const { empresa } = await livroFiscal.ficticio(req, filial);
	const titulo = (codigo, parcela, vencimento, juros) => ({ codigo, documento: '1520', parcela, emissao: '2026-10-05', vencimento, valor: 450, juros, multa: 0, acrescimo: 0, desconto: 0, valor_pago: 450 + juros, historico: 'Venda de mercadorias' });
	const titulos = [titulo(1001, 1, '2026-11-05', 12.5), titulo(1002, 2, '2026-12-05', 0)];
	return montarDados({
		empresa,
		pessoa: {
			codigo: 101, nome: 'Cliente Exemplo Ltda', apelido: 'Cliente Exemplo', documento: '11444777000161', rg_ie: '9087654321', endereco: 'Rua das Flores, 250', logradouro: 'Rua das Flores',
			numero: '250', complemento: '', bairro: 'Jardim Novo', cidade: 'Maringá', uf: 'PR', cidade_uf: 'Maringá/PR', cep: '87020000', telefone: '4430000000', telefone_residencial: '', celular: '44900000000', email: 'cliente@exemplo.com.br',
		},
		comprovante: {
			codigo: 1001, cod_baixa: 320, data: hoje(), caixa: 'Caixa 1', titulos, totais: { valor: 900, juros: 12.5, desconto: 0, pago: 912.5 },
			formas: [{ forma: 'Dinheiro', valor: 420, detalhe: '' }, { forma: 'Pix', valor: 500, detalhe: '' }], troco: 7.5, credito_gerado: 0,
			em_aberto: { quantidade: 1, valor: 450, titulos: [{ codigo: 1003, documento: '1520', parcela: 3, vencimento: '2027-01-05', valor: 450 }] },
		},
	});
}

module.exports = { TIPO, dados, ficticio, montarDados };
