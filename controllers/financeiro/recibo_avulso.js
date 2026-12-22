const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { extenso } = require('./contas_receber_acoes')._interno;
const textos = require('../../services/parametro/textos_empresa');
const valores = require('../../services/parametro/textos_empresa/valores');

/*
 * Financeiro > Utilitários > Emissão de recibo (Recibo.pas do desktop): recibo avulso, sem título e sem gravar nada.
 * A tela preenche o pagador (sacado) e o recebedor (sacador/emitente) a partir da empresa, de um cliente, de um fornecedor
 * ou de um colaborador (F4, F5, F6 e F7 do desktop), e o front gera o PDF. Exige 071.01; cliente e fornecedor pedem também
 * a consulta do cadastro (001.01 / 002.01), como o desktop.
 *
 *   GET /recibo_avulso/pessoa?origem=empresa|cliente|fornecedor|colaborador&codigo=   dados para o recibo
 *   GET /recibo_avulso/extenso?valor=                                                    valor por extenso
 *   GET /recibo_avulso/modelo?empresa=                                                   a empresa tem recibo configurado?
 *   POST /recibo_avulso/documento                                                        recibo com o texto configurado na empresa
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';
const PERMISSOES = {
	recibo: { codigo: '071.01', acao: 'emitir recibos', caminho: `${CAMINHO} &gt; Aba Financeiro &gt; Utilitários &gt; 071 - Recibo &gt; Marcar Acessar (071.01)` },
	cliente: { codigo: '001.01', acao: 'consultar clientes', caminho: `${CAMINHO} &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro &gt; Marcar Consultar (001.01)` },
	fornecedor: { codigo: '002.01', acao: 'consultar fornecedores', caminho: `${CAMINHO} &gt; Aba Compra e Estoque &gt; Cadastros &gt; 002 - Fornecedores &gt; Marcar Consultar (002.01)` },
};
const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT });
const t = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();

async function exigir(req, res, p) {
	if (req.supervisor === 'S' || req.restrito || (await helper.verificarPermissao(p.codigo, req.userId))) return true;
	res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`, permissao: p.codigo });
	return false;
}

/** Logradouro com número e complemento, como o desktop monta ("Rua X, 10 - Sala 2"). */
const logradouro = (end, num, comp) => {
	const complemento = t(comp).replace(/^[-\s]+/, '');
	return [t(end), t(num) ? `, ${t(num)}` : '', complemento ? ` - ${complemento}` : ''].join('');
};
const pessoa = (r, { nome, documento, rg }) => ({
	nome: t(nome), documento: t(documento), rg_ie: t(rg), endereco: logradouro(r.ENDERECO, r.NUMERO, r.COMPLEMENTO), bairro: t(r.BAIRRO),
	cep: t(r.CEP), cidade: t(r.CIDADE), uf: t(r.ESTADO),
});

/** GET /recibo_avulso/pessoa */
module.exports.pessoa = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.recibo))) return;
		const origem = String(req.query.origem || '');
		const codigo = Number(helper.verificarDecodificarPk(req.query.codigo)) || 0;
		if (!codigo) return res.status(422).json({ message: 'Informe o código.' });
		let r = null;
		if (origem === 'empresa') {
			if (!(await filiais.liberada(req, codigo))) return res.status(404).json({ message: 'Empresa não encontrada.' });
			[r] = await consultar(`SELECT * FROM ${PRI()}.empresas WHERE FILIAL = :c`, { c: codigo });
			if (r) {
				return res.json({ ...pessoa(r, { nome: r.RAZAO_SOCIAL, documento: r.CNPJ, rg: r.INSCRICAO }), fantasia: t(r.NOME_FANTASIA), telefone: t(r.TELEFONE), email: t(r.EMAIL), empresa: codigo });
			}
		} else if (origem === 'cliente') {
			if (!(await exigir(req, res, PERMISSOES.cliente))) return;
			[r] = await consultar(`SELECT * FROM ${PUB()}.cad_clie WHERE CODIGO = :c`, { c: codigo });
			if (r) {
				// Endereço de cobrança quando houver (TEndereco.CreateEnderecoCobrancaCliente), senão o principal
				const cob = t(r.ENDERECO_C) ? { ENDERECO: r.ENDERECO_C, NUMERO: r.NUMERO_C, COMPLEMENTO: r.COMPLEMENTO_C, BAIRRO: r.BAIRRO_C, CEP: r.CEP_C, CIDADE: r.CIDADE_C, ESTADO: r.ESTADO_C } : r;
				return res.json({ ...pessoa(cob, { nome: t(r.NOME) || t(r.APELIDO), documento: r.CPF, rg: r.RG }), cobranca: !!t(r.ENDERECO_C) });
			}
		} else if (origem === 'fornecedor') {
			if (!(await exigir(req, res, PERMISSOES.fornecedor))) return;
			[r] = await consultar(`SELECT * FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: codigo });
			if (r) return res.json(pessoa(r, { nome: t(r.RAZAO_SOCIAL) || t(r.NOME_FANTASIA), documento: r.CNPJ, rg: r.INSCRICAO }));
		} else if (origem === 'colaborador') {
			[r] = await consultar(`SELECT * FROM ${PUB()}.cad_vend WHERE CODIGO = :c`, { c: codigo });
			if (r) return res.json(pessoa(r, { nome: r.NOME, documento: r.CPF, rg: r.RG }));
		} else {
			return res.status(422).json({ message: 'Origem inválida (empresa, cliente, fornecedor ou colaborador).' });
		}
		res.status(404).json({ message: 'Cadastro não encontrado.' });
	} catch (e) {
		console.error('Recibo avulso (pessoa):', e);
		res.status(500).json({ message: 'Não foi possível buscar os dados agora.' });
	}
};

/** GET /recibo_avulso/extenso */
module.exports.extenso = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.recibo))) return;
	const valor = Math.round((Number(req.query.valor) || 0) * 100) / 100;
	res.json({ valor, extenso: valor > 0 ? extenso(valor) : '' });
};

function responderErro(res, erro, acao) {
	if (erro instanceof textos.ErroTexto) return res.status(erro.status).json({ message: erro.message });
	console.error(`Recibo avulso (${acao}):`, erro);
	return res.status(500).json({ message: `Não foi possível ${acao} agora.` });
}

/** GET /recibo_avulso/modelo — se a empresa tem o recibo configurado (Parâmetros > Configuração do recibo). */
module.exports.modelo = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.recibo))) return;
		const empresa = Number(req.query.empresa) || 0;
		const cfg = empresa && (await filiais.liberada(req, empresa)) ? await textos.ler('recibo', empresa) : null;
		res.json({ empresa, configurado: !!cfg && cfg.configurado });
	} catch (e) { responderErro(res, e, 'consultar o recibo da empresa'); }
};

/** POST /recibo_avulso/documento — recibo com o texto configurado na empresa: { forma, texto }. */
module.exports.documento = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.recibo))) return;
		const dados = req.body || {};
		const empresa = Number(dados.empresa) || 0;
		if (!empresa || !(await filiais.liberada(req, empresa))) return res.status(422).json({ message: 'Escolha uma empresa liberada para você.' });
		const r = await textos.montar('recibo', empresa, valores.recibo(dados, await valores.empresa(empresa)));
		if (!r.configurado) return res.status(422).json({ message: 'Esta empresa não tem o recibo configurado. Desmarque "Usar o recibo configurado" para usar o modelo padrão.' });
		res.json({ forma: r.forma, texto: r.texto });
	} catch (e) { responderErro(res, e, 'montar o recibo'); }
};
