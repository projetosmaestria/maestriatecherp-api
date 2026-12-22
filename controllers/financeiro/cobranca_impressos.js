const Sequelize = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const dados = require('../../services/financeiro/cobranca/dados');
const cobranca = require('./cobranca');
const receber = require('./contas_receber');
const { extenso } = require('./contas_receber_acoes')._interno;
const { nomeTitulo } = require('./cobranca_acoes')._interno;

/*
 * Financeiro > Recebimentos > Cobranças: dados da duplicata e do recibo dos títulos selecionados. O PDF é montado
 * pelo front (Dompdf), como os demais relatórios do SAX Web.
 *
 * Duplicata (desktop: btnImprimirDuplicataClick / QRDUPLICATA): uma por título (duas por página, ou duas vias do
 * mesmo título), com fatura (nota), valor (valor + acréscimo), sacado com o endereço de cobrança quando houver,
 * valor por extenso e as instruções do tipo de recebimento. "Agrupada" (desktop: Agrupar e imprimir): uma duplicata
 * com a soma dos títulos de um mesmo cliente e vencimento, sem mexer nos títulos. Depois de gerar, os títulos ficam
 * com duplicata impressa (IMPRES_DUPLIC = 'S'), como o desktop.
 * Recibo (desktop: relatório de recibos dos selecionados): um por título, com o valor recebido (ou, em aberto, o valor
 * a receber) e o valor por extenso.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: Sequelize.QueryTypes.SELECT, replacements });
const FIN = () => bancoEmpresa.banco('financeiro');
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const r2 = (v) => Math.round(n(v) * 100) / 100;
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

async function notas(titulos) {
	const ids = [...new Set(titulos.map((x) => n(x.chave_mvto)).filter(Boolean))];
	if (!ids.length) return new Map();
	const linhas = await consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.TOTAL_NF total, TRIM(s.NOME) serie FROM ${PRI()}.cad_nf nf
		LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE WHERE nf.CODIGO IN (:l)`, { l: ids });
	return new Map(linhas.map((x) => [n(x.codigo), x]));
}

async function inscricoes(filiais) {
	if (!filiais.length) return new Map();
	const linhas = await consultar(`SELECT FILIAL f, TRIM(INSCRICAO) inscricao FROM ${PRI()}.empresas WHERE FILIAL IN (:l)`, { l: filiais });
	return new Map(linhas.map((x) => [n(x.f), x.inscricao]));
}

const empresaDoc = (e, inscricao) => ({
	codigo: n(e.codigo), razao_social: t(e.razao_social) || t(e.nome_fantasia), cnpj: t(e.cnpj), inscricao: t(inscricao),
	endereco: [t(e.endereco), t(e.numero)].filter(Boolean).join(', '), complemento: t(e.complemento), bairro: t(e.bairro),
	cidade: t(e.cidade), estado: t(e.estado), cep: t(e.cep), telefone: t(e.telefone),
});

/*
 * Cabeçalho da duplicata (desktop: F4 "Cabeçalho..." da ImprimeDuplicatas, tela DadosDuplicata): os dados do emitente
 * impressos na duplicata podem ser trocados só para esta impressão, sem gravar no cadastro da empresa. Como no desktop,
 * só vale com a razão social preenchida e vale para todas as duplicatas geradas.
 */
const CAMPOS_CABECALHO = {
	razao_social: ['Razão social', 100], cnpj: ['CNPJ/CPF', 20], inscricao: ['Inscrição estadual', 20], endereco: ['Endereço', 150],
	bairro: ['Bairro', 60], cidade: ['Cidade', 60], estado: ['UF', 2], cep: ['CEP', 10], telefone: ['Telefone', 20],
};
const UFS = new Set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO EX'.split(' '));

/** Cabeçalho informado no corpo: null quando não há (ou sem razão social), { erros } quando inválido. */
function cabecalhoDoCorpo(entrada) {
	if (!entrada || typeof entrada !== 'object') return null;
	const c = Object.fromEntries(Object.keys(CAMPOS_CABECALHO).map((k) => [k, t(entrada[k])]));
	if (!c.razao_social) return null;
	c.estado = c.estado.toUpperCase();
	const erros = Object.entries(CAMPOS_CABECALHO).filter(([k, [, max]]) => c[k].length > max).map(([k, [rotulo, max]]) => `${rotulo}: no máximo ${max} caracteres.`);
	if (c.estado && !UFS.has(c.estado)) erros.push('UF inválida.');
	return erros.length ? { erros } : c;
}

const sacadoDoc = (c) => {
	const e = c.endereco_cobranca || {};
	return {
		nome: t(c.nome) || t(c.apelido), documento: t(c.cpf), inscricao: t(c.rg), telefone: t(c.telefone_com),
		endereco: [[e.logradouro, e.numero].map(t).filter(Boolean).join(', '), t(e.complemento)].filter(Boolean).join(' - '),
		bairro: t(e.bairro), cidade: t(e.cidade), estado: t(e.estado), cep: t(e.cep),
	};
};

/** GET /cobranca/cabecalho?filial= — dados da empresa para preencher o cabeçalho da duplicata (nada é gravado). */
module.exports.cabecalho = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.imprimir))) return;
		const filial = n(req.query.filial);
		if (!filial) return res.status(422).json({ message: 'Informe a empresa.' });
		if (!(await filiais.liberada(req, filial))) return res.status(403).json({ message: 'Esta empresa não está liberada para você (Cadastros > Colaboradores > Liberação de filial).' });
		const [emp, ies] = await Promise.all([dados.empresas([filial]), inscricoes([filial])]);
		const e = emp.get(filial);
		if (!e) return res.status(404).json({ message: 'Empresa não encontrada.' });
		const doc = empresaDoc(e, ies.get(filial));
		res.json({ data: { ...doc, endereco: [doc.endereco, doc.complemento].filter(Boolean).join(' - ') } });
	} catch (erro) {
		console.error('Cabeçalho da duplicata (cobrança):', erro);
		res.status(500).json({ message: 'Erro ao ler os dados da empresa.' });
	}
};

/** POST /cobranca/duplicata { codigos, agrupar, cabecalho } — dados das duplicatas e marca como impressas. */
module.exports.duplicata = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.imprimir))) return;
		const corpo = req.body || {};
		const cabecalho = cabecalhoDoCorpo(corpo.cabecalho);
		if (cabecalho && cabecalho.erros) return res.status(422).json({ message: 'O cabeçalho da duplicata tem campos inválidos.', erros: cabecalho.erros });
		const titulos = await cobranca.titulosDaSelecao(req, res, corpo.codigos, 300);
		if (!titulos) return;
		const agrupar = corpo.agrupar === true || corpo.agrupar === 'S';
		if (agrupar) {
			const clientes = new Set(titulos.map((x) => n(x.cliente)));
			const vencimentos = new Set(titulos.map((x) => dados.dataIso(x.vencimento)));
			if (clientes.size > 1 || vencimentos.size > 1) {
				return res.status(422).json({ message: 'Para agrupar numa duplicata só, todos os títulos selecionados precisam ser do mesmo cliente e do mesmo vencimento.' });
			}
		}
		const [apoio, nfs, ies] = await Promise.all([dados.apoio(titulos), notas(titulos), inscricoes([...new Set(titulos.map((x) => n(x.filial)))])]);
		const tipoDe = (x) => apoio.tipos.get(n(x.tipo_recebimento)) || {};
		const instrucoes = (x) => [t(tipoDe(x).demonstrativo), t(tipoDe(x).instrucoes_caixa)].filter(Boolean);
		// Emitente: o da empresa do título ou, com o cabeçalho informado, o cabeçalho (mantém o código para o logo)
		const emitente = (filial) => {
			const doc = empresaDoc(apoio.empresas.get(filial) || {}, ies.get(filial));
			return cabecalho ? { ...doc, ...cabecalho, complemento: '' } : doc;
		};

		let duplicatas;
		if (agrupar) {
			const x0 = titulos[0];
			const valor = r2(titulos.reduce((s, x) => s + n(x.valor), 0));
			const notasDosTitulos = titulos.map((x) => nfs.get(n(x.chave_mvto))).filter(Boolean);
			duplicatas = [{
				agrupada: true,
				empresa: emitente(n(x0.filial)),
				fatura_valor: r2([...new Map(notasDosTitulos.map((nf) => [n(nf.codigo), nf])).values()].reduce((s, nf) => s + n(nf.total), 0)),
				fatura_numero: '',
				numero: '*',
				documentos: titulos.map((x) => t(x.documento)).join(', '),
				valor, valor_extenso: extenso(valor),
				vencimento: dados.dataIso(x0.vencimento), emissao: hoje(),
				sacado: sacadoDoc(apoio.clientes.get(n(x0.cliente)) || {}),
				instrucoes: instrucoes(x0),
			}];
		} else {
			duplicatas = titulos.map((x) => {
				const nf = nfs.get(n(x.chave_mvto));
				const valor = r2(n(x.valor) + n(x.acrescimo));
				return {
					codigo: n(x.codigo),
					empresa: emitente(n(x.filial)),
					fatura_valor: nf ? r2(nf.total) : null,
					fatura_numero: nf ? `${nf.serie ? `${nf.serie}-` : ''}${nf.numero}` : '',
					numero: t(x.documento),
					valor, valor_extenso: extenso(valor),
					vencimento: dados.dataIso(x.vencimento), emissao: dados.dataIso(x.data_lancamento),
					sacado: sacadoDoc(apoio.clientes.get(n(x.cliente)) || {}),
					instrucoes: instrucoes(x),
				};
			});
		}

		// Duplicata impressa (desktop: IMPRES_DUPLIC = 'S' depois de confirmar a impressão)
		const pendentes = titulos.filter((x) => t(x.impres_duplic) !== 'S');
		if (pendentes.length) {
			await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET IMPRES_DUPLIC = 'S' WHERE CODIGO IN (:l)`, { replacements: { l: pendentes.map((x) => n(x.codigo)) } });
			for (const x of pendentes) {
				await auditoria.registrar(req, {
					tabela: 'ct_receb', entidade: 'Conta a receber', registroId: x.codigo, acao: 'A',
					rotulos: { impres_duplic: 'Duplicata impressa' }, antes: { impres_duplic: 'Não' }, depois: { impres_duplic: agrupar ? 'Sim (agrupada)' : 'Sim' },
					descricao: `doc. ${t(x.documento)} - Cobranças`,
				});
			}
		}
		res.json({ data: duplicatas, marcadas: pendentes.length });
	} catch (erro) {
		console.error('Duplicata (cobrança):', erro);
		res.status(500).json({ message: 'Erro ao montar as duplicatas.' });
	}
};

/** POST /cobranca/recibo { codigos } — dados dos recibos (um por título). */
module.exports.recibo = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.acessar))) return;
		const titulos = await cobranca.titulosDaSelecao(req, res, (req.body || {}).codigos, 300);
		if (!titulos) return;
		const apoio = await dados.apoio(titulos);
		const data = titulos.map((x) => {
			const pago = n(x.valor_pago) > 0 || !!dados.dataIso(x.data_pagamento);
			const valor = pago ? r2(x.valor_pago) : r2(n(x.valor) - n(x.desconto) + n(x.juros) + n(x.multa) + n(x.acrescimo));
			const venc = dados.dataIso(x.vencimento);
			const historico = receber.textoHistorico(x.historico).trim();
			const e = apoio.empresas.get(n(x.filial)) || {};
			const c = apoio.clientes.get(n(x.cliente)) || {};
			return {
				codigo: helper.verificarCodificarPk(x.codigo), documento: t(x.documento), filial: n(x.filial), baixado: pago,
				empresa: { razao_social: t(e.razao_social), nome_fantasia: t(e.nome_fantasia), cnpj: t(e.cnpj), cidade: t(e.cidade), estado: t(e.estado) },
				cliente: { nome: t(c.nome) || t(c.apelido), cpf: t(c.cpf), endereco: t(c.endereco), numero: t(c.numero), bairro: t(c.bairro), cidade: t(c.cidade), estado: t(c.estado), cep: t(c.cep) },
				valor, valor_extenso: extenso(valor), data: pago ? dados.dataIso(x.data_pagamento) : hoje(),
				referencia: `Recebimento do documento: ${t(x.documento)}; Parcela: ${n(x.parcela)}; Vencimento: ${venc ? venc.split('-').reverse().join('/') : ''}${historico ? ` - ${historico}` : ''}`,
				titulo: nomeTitulo(x),
			};
		});
		res.json({ data });
	} catch (erro) {
		console.error('Recibo (cobrança):', erro);
		res.status(500).json({ message: 'Erro ao montar os recibos.' });
	}
};
