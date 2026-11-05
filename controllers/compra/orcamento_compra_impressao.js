const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const regras = require('./orcamento_compra_regras');
const helper = require('../../utils/helper.util');

/*
 * Impressão do orçamento/pedido de compra para enviar ao fornecedor (SAX Web: PDF de Compras > Orçamentos).
 *
 *   GET /orcamentos_compra/impressao?codigos=1,2,3   (até 10, na ordem informada)
 *
 * Mesmos dados que o SAX desktop imprime (VENDAS/ORCA_PED_COMPRA.pas, imprimirORC/ImprimirPED com os modelos de
 * config_impressao "OC"/"PC"): empresa do orçamento (razão social, fantasia, CNPJ, IE, endereço, telefone, e-mail,
 * site e logo), fornecedor (com o contato do orçamento),
 * comprador e solicitante com contato, setor, itens com o código do produto no fornecedor (for_prod.COD_PROD),
 * referências e marca, serviços, totais, frete e transportadora, forma de pagamento, parcelas, previsão e
 * informações de entrega, nº do pedido no fornecedor e observações. Casas decimais de quantidade e unitário de
 * Empresa > Parâmetros (DECIMAL_PROD_QTDE_COMPRAS / DECIMAL_PROD_UNIT_COMPRAS), como no desktop.
 *
 * Permissão do desktop para imprimir: orçamento 027.06 (Visualizar), pedido 028.04 (Visualizar) — 403 com o caminho.
 * Só as empresas liberadas ao usuário e os fornecedores da lista do colaborador: 404 se algum código não existir ou
 * não for visível. No pedido, os itens reprovados (aprovação parcial) ficam de fora, como no modelo do desktop.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => `${P()}_financeiro`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
// Preenchimentos do desktop que não identificam nada: "(  )    -", "0", só símbolos
const valido = (v) => (/[0-9A-Za-zÀ-ú]/.test(texto(v)) && !/^[0\s().\-/]*$/.test(texto(v)) ? texto(v) : '');
const telefone = (v) => { const d = texto(v).replace(/\D/g, ''); return d.length >= 8 && !/^0+$/.test(d.slice(2)) ? texto(v) : ''; };
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) && String(v) > '1900' ? String(v).slice(0, 10) : null);

const LIMITE = 10;
const SITUACOES = {
	EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado',
	BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado',
};
// Nomes do frete como no desktop (campo F7 dos modelos de impressão)
const FRETES = {
	C: 'Por conta do emitente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros',
	R: 'Próprio remetente', D: 'Próprio destinatário', S: 'Sem frete',
};

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSOES = {
	orcamento: { codigo: '027.06', nome: 'Visualizar', acao: 'imprimir orçamentos de compra', grupo: 'Compra &gt; 027 - Orçamentos' },
	pedido: { codigo: '028.04', nome: 'Visualizar', acao: 'imprimir pedidos de compra', grupo: 'Compra &gt; 028 - Pedidos' },
};
const aviso = (x) => `Você não tem permissão para ${x.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${x.grupo} &gt; Marcar ${x.nome} (${x.codigo})</small>`;

const endereco = (e) => [
	[texto(e.endereco), texto(e.numero)].filter(Boolean).join(', '),
	texto(e.complemento),
].filter(Boolean).join(' - ');

async function cabecalhos(req, codigos) {
	return consultar(`
		SELECT c.CODIGO codigo, c.FILIAL filial, c.SITUACAO situacao, c.FORNECEDOR fornecedor_codigo, c.SETOR setor_codigo,
		       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro,
		       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
		       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) data_recebimento,
		       TIME_FORMAT(c.HORA_RECEB, '%H:%i') hora_recebimento, TRIM(c.INFO_ENTREGA) info_entrega,
		       c.TOTAL_PRODUTOS total_produtos, c.TOTAL_SERVICOS total_servicos, c.DESC_PROD desconto_produtos, c.DESC_SERV desconto_servicos,
		       c.VALOR_FRETE frete, c.VALOR_SEGURO seguro, c.OUTRAS_DESPESAS outras_despesas, c.TOTAL_IPI ipi, c.TOTAL_ICMS_ST icms_st,
		       c.TOTAL_GERAL total_geral, c.FRETE tipo_frete, TRIM(c.CONTATO) contato, TRIM(c.NUMERO_PEDIDO_FORNECEDOR) numero_pedido_fornecedor,
		       TRIM(c.PLACA) placa, CONVERT(c.OBSERVACOES USING latin1) observacoes,
		       c.QTDE_PGTO qtde_parcelas,
		       TRIM(f.RAZAO_SOCIAL) f_razao, TRIM(f.NOME_FANTASIA) f_fantasia, TRIM(f.CNPJ) f_documento, TRIM(f.INSCRICAO) f_ie,
		       TRIM(f.ENDERECO) f_endereco, TRIM(f.NUMERO) f_numero, TRIM(f.COMPLEMENTO) f_complemento, TRIM(f.BAIRRO) f_bairro,
		       TRIM(f.CEP) f_cep, TRIM(f.CIDADE) f_cidade, TRIM(f.ESTADO) f_uf, TRIM(f.TELEFONE) f_telefone, TRIM(f.CELULAR) f_celular,
		       TRIM(f.FAX) f_fax, TRIM(f.email) f_email,
		       c.TRANSPORTADORA transportadora_codigo, TRIM(t.RAZAO_SOCIAL) t_razao, TRIM(t.CNPJ) t_documento, TRIM(t.TELEFONE) t_telefone,
		       c.COMPRADOR comprador_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) comprador_nome, TRIM(v.TELEFONE) comprador_telefone,
		       TRIM(v.CELULAR) comprador_celular, TRIM(v.EMAIL) comprador_email,
		       c.SOLICITANTE solicitante_codigo, COALESCE(NULLIF(TRIM(s.NOME), ''), s.APELIDO) solicitante_nome,
		       fp.DESCRICAO forma_pagamento, se.NOME setor_nome
		  FROM ${PRI()}.cad_comp c
		  LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = c.FORNECEDOR
		  LEFT JOIN ${PUB()}.cad_forn t ON t.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0
		  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.COMPRADOR AND c.COMPRADOR > 0
		  LEFT JOIN ${PUB()}.cad_vend s ON s.CODIGO = c.SOLICITANTE AND c.SOLICITANTE > 0
		  LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
		  LEFT JOIN ${PRI()}.setores se ON se.CODIGO = c.SETOR AND c.SETOR > 0
		 WHERE c.CODIGO IN (:codigos)${await regras.visibilidade(req, 'c')}`, { codigos });
}

async function empresas(filiais) {
	if (!filiais.length) return new Map();
	const linhas = await consultar(`
		SELECT FILIAL filial, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) ie,
		       TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CEP) cep,
		       TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(TELEFONE) telefone, TRIM(FAX) fax, TRIM(EMAIL) email, TRIM(SITE) site,
		       DECIMAL_PROD_QTDE_COMPRAS casas_quantidade, DECIMAL_PROD_UNIT_COMPRAS casas_unitario, LOGOMARCA logomarca, LOGONFE logonfe
		  FROM ${PRI()}.empresas WHERE FILIAL IN (:filiais)`, { filiais });
	return new Map(linhas.map((e) => [Number(e.filial), e]));
}

// Logo gravada pelo desktop (LOGOMARCA ou, na falta, LOGONFE), como em GET /empresa/:id/logo
function tipoImagem(b) {
	if (!b || b.length < 4) return null;
	if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
	if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
	if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
	if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
	return null;
}
function logo(e) {
	const imagem = [e.logomarca, e.logonfe].map((x) => (x ? Buffer.from(x) : null)).find((b) => tipoImagem(b));
	return imagem ? { mime: tipoImagem(imagem), base64: imagem.toString('base64') } : null;
}

async function itensDos(codigos) {
	return consultar(`
		SELECT p.ORDEM orcamento, p.SEQUENCIA sequencia, p.PRODUTO produto, TRIM(d.DESCRICAO) descricao, TRIM(p.COMPLEMENTO) complemento,
		       TRIM(p.UNIDADE) unidade, p.QUANTIDADE quantidade, p.UNITARIO unitario, p.DESCONTO desconto, p.APROVADO aprovado,
		       TRIM(d.NUM_ORIGINAL) referencia, TRIM(d.NUM_FABRICANTE) numero_fabricante, TRIM(m.DESCRICAO) marca,
		       (SELECT TRIM(fp.COD_PROD) FROM ${PRI()}.for_prod fp
		         WHERE fp.FORNECEDOR = c.FORNECEDOR AND fp.PRODUTO = p.PRODUTO AND TRIM(fp.COD_PROD) <> ''
		         ORDER BY fp.ULT_COMPRA DESC, fp.CODIGO DESC LIMIT 1) codigo_fornecedor
		  FROM ${PRI()}.pro_comp p
		  JOIN ${PRI()}.cad_comp c ON c.CODIGO = p.ORDEM
		  LEFT JOIN ${PUB()}.cad_prod d ON d.CODIGO = p.PRODUTO
		  LEFT JOIN ${PUB()}.cad_pmar m ON m.CODIGO = d.MARCA AND d.MARCA > 0
		 WHERE p.ORDEM IN (:codigos)
		 ORDER BY p.ORDEM, p.SEQUENCIA`, { codigos });
}

async function servicosDos(codigos) {
	return consultar(`
		SELECT s.ORDEM orcamento, s.SEQUENCIA sequencia, s.SERVICO servico, TRIM(cs.APLICACAO) descricao, s.QUANTIDADE quantidade,
		       s.UNITARIO unitario, s.DESCONTO desconto, s.APROVADO aprovado
		  FROM ${PRI()}.ser_comp s
		  LEFT JOIN ${PUB()}.cad_serv cs ON cs.CODIGO = s.SERVICO
		 WHERE s.ORDEM IN (:codigos)
		 ORDER BY s.ORDEM, s.SEQUENCIA`, { codigos });
}

async function parcelasDos(codigos) {
	return consultar(`
		SELECT p.ORDEM orcamento, p.PARCELA parcela, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') vencimento, p.VALOR valor, TRIM(r.NOME) tipo
		  FROM ${PRI()}.par_comp p
		  LEFT JOIN ${FIN()}.tip_rece r ON r.CODIGO = p.TIPO_RECEB
		 WHERE p.ORDEM IN (:codigos)
		 ORDER BY p.ORDEM, p.PARCELA`, { codigos });
}

const casas = (v, padrao) => { const c = parseInt(v, 10); return Number.isInteger(c) && c >= 0 && c <= 7 ? c : padrao; };

/** GET /orcamentos_compra/impressao?codigos=1,2 — dados da impressão de até 10 orçamentos/pedidos. */
module.exports.impressao = async function (req, res) {
	try {
		const codigos = [...new Set(String(req.query.codigos || '').split(',')
			.map((c) => parseInt(c, 10))
			.filter((c) => Number.isInteger(c) && c > 0))];
		if (!codigos.length) return res.status(422).json({ message: 'Informe os orçamentos que serão impressos.' });
		if (codigos.length > LIMITE) return res.status(422).json({ message: `A impressão aceita até ${LIMITE} orçamentos por vez. Selecione menos orçamentos.` });

		const lista = await cabecalhos(req, codigos);
		const porCodigo = new Map(lista.map((c) => [Number(c.codigo), c]));
		const faltando = codigos.filter((c) => !porCodigo.has(c));
		if (faltando.length) {
			return res.status(404).json({
				message: faltando.length === 1
					? `Orçamento de compra ${faltando[0]} não encontrado.`
					: `Orçamentos de compra não encontrados: ${faltando.join(', ')}.`,
				nao_encontrados: faltando,
			});
		}

		// Permissão de impressão do desktop: orçamento 027.06, pedido 028.04
		const tipos = new Set(lista.map((c) => (regras.ehPedido(c.situacao, c.data_pedido) ? 'pedido' : 'orcamento')));
		for (const tipo of ['orcamento', 'pedido']) {
			if (tipos.has(tipo) && !(await helper.verificarPermissao(PERMISSOES[tipo].codigo, req.userId))) {
				return res.status(403).json({ message: aviso(PERMISSOES[tipo]) });
			}
		}

		const [mapaEmpresas, itens, servicos, parcelas] = await Promise.all([
			empresas([...new Set(lista.map((c) => Number(c.filial)).filter(Boolean))]),
			itensDos(codigos), servicosDos(codigos), parcelasDos(codigos),
		]);
		const logos = new Map();

		const data = codigos.map((codigo) => {
			const c = porCodigo.get(codigo);
			const pedido = regras.ehPedido(c.situacao, c.data_pedido);
			const e = mapaEmpresas.get(Number(c.filial)) || {};
			if (e.filial && !logos.has(Number(e.filial))) logos.set(Number(e.filial), logo(e));
			const daOrdem = (l) => l.filter((x) => Number(x.orcamento) === codigo);
			// No pedido, os itens reprovados na aprovação parcial não são comprados
			const comprado = (x) => !(pedido && x.aprovado === 'R');
			return {
				codigo, tipo: pedido ? 'pedido' : 'orcamento', situacao: c.situacao, situacao_nome: SITUACOES[c.situacao] || c.situacao,
				data_cadastro: dataIso(c.data_cadastro), data_pedido: dataIso(c.data_pedido),
				empresa: {
					codigo: Number(c.filial) || null, razao_social: valido(e.razao_social), nome_fantasia: valido(e.nome_fantasia),
					cnpj: valido(e.cnpj), ie: valido(e.ie), endereco: endereco(e), bairro: valido(e.bairro), cep: valido(e.cep),
					cidade: valido(e.cidade), uf: valido(e.uf), telefone: telefone(e.telefone), fax: telefone(e.fax),
					email: texto(e.email).includes('@') ? texto(e.email) : '', site: valido(e.site),
				},
				casas: { quantidade: casas(e.casas_quantidade, 3), unitario: casas(e.casas_unitario, 2) },
				fornecedor: {
					codigo: c.fornecedor_codigo, razao_social: valido(c.f_razao), nome_fantasia: valido(c.f_fantasia), documento: valido(c.f_documento),
					ie: valido(c.f_ie), endereco: endereco({ endereco: c.f_endereco, numero: c.f_numero, complemento: c.f_complemento }),
					bairro: valido(c.f_bairro), cep: valido(c.f_cep), cidade: valido(c.f_cidade), uf: valido(c.f_uf),
					telefone: telefone(c.f_telefone), celular: telefone(c.f_celular), fax: telefone(c.f_fax),
					email: texto(c.f_email).includes('@') ? texto(c.f_email) : '', contato: valido(c.contato),
				},
				comprador: c.comprador_codigo > 0 ? {
					codigo: c.comprador_codigo, nome: texto(c.comprador_nome), telefone: telefone(c.comprador_telefone),
					celular: telefone(c.comprador_celular), email: texto(c.comprador_email).includes('@') ? texto(c.comprador_email) : '',
				} : null,
				solicitante: c.solicitante_codigo > 0 ? { codigo: c.solicitante_codigo, nome: texto(c.solicitante_nome) } : null,
				setor: c.setor_codigo > 0 ? { codigo: c.setor_codigo, nome: texto(c.setor_nome) } : null,
				numero_pedido_fornecedor: valido(c.numero_pedido_fornecedor),
				entrega: {
					data: dataIso(c.data_recebimento), hora: c.hora_recebimento && c.hora_recebimento !== '00:00' ? c.hora_recebimento : '',
					info: valido(c.info_entrega),
				},
				frete: {
					tipo: c.tipo_frete || 'S', nome: FRETES[c.tipo_frete] || FRETES.S,
					transportadora: c.transportadora_codigo > 0 && valido(c.t_razao)
						? { codigo: c.transportadora_codigo, nome: valido(c.t_razao), documento: valido(c.t_documento), telefone: telefone(c.t_telefone) } : null,
					placa: valido(c.placa),
				},
				forma_pagamento: valido(c.forma_pagamento),
				observacoes: texto(c.observacoes),
				itens: daOrdem(itens).filter(comprado).map((i) => ({
					sequencia: i.sequencia, produto: i.produto, descricao: texto(i.descricao) || `Produto ${i.produto}`, complemento: valido(i.complemento),
					codigo_fornecedor: valido(i.codigo_fornecedor), referencia: valido(i.referencia), numero_fabricante: valido(i.numero_fabricante),
					marca: valido(i.marca), unidade: texto(i.unidade), quantidade: n(i.quantidade), unitario: Math.round(n(i.unitario) * 1e7) / 1e7,
					desconto: r2(i.desconto), total: r2(n(i.quantidade) * n(i.unitario) - n(i.desconto)),
				})),
				servicos: daOrdem(servicos).filter(comprado).map((s) => ({
					sequencia: s.sequencia, servico: s.servico, descricao: texto(s.descricao) || `Serviço ${s.servico}`, quantidade: n(s.quantidade),
					unitario: Math.round(n(s.unitario) * 1e7) / 1e7, desconto: r2(s.desconto), total: r2(n(s.quantidade) * n(s.unitario) - n(s.desconto)),
				})),
				parcelas: daOrdem(parcelas).map((p) => ({ parcela: p.parcela, vencimento: dataIso(p.vencimento), valor: r2(p.valor), tipo: texto(p.tipo) })),
				valores: {
					produtos: r2(c.total_produtos), servicos: r2(c.total_servicos), descontos: r2(n(c.desconto_produtos) + n(c.desconto_servicos)),
					frete: r2(c.frete), seguro: r2(c.seguro), outras_despesas: r2(c.outras_despesas), ipi: r2(c.ipi), icms_st: r2(c.icms_st),
					total: r2(c.total_geral),
				},
			};
		});

		res.json({ data, logos: Object.fromEntries(logos), limite: LIMITE });
	} catch (erro) {
		console.error('Erro ao gerar a impressão do orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao gerar a impressão do orçamento de compra.' });
	}
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.LIMITE = LIMITE;
