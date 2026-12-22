/**
 * Licença do Open Finance: quantas contas a empresa pode ligar (Contas movimento > Open Finance).
 *
 * A quantidade contratada fica na Xkey (Xkey Chamados > Habilitações > Produtos: "Usuários" do módulo OpenFinance do
 * SAX - OpenFinance), somada entre a matriz e as filiais (mesma raiz de CNPJ; CPF inteiro para pessoa física). Em uso:
 * as contas do grupo conectadas ao banco ou ainda aguardando a autorização (com 3 contratadas, 1 ativa e 2 pendentes não
 * cabe outra); revogada e desligada não contam. Quem conta é a Xkey, na TecnoSpeed: o ERP não sabe se a pendente segue
 * pendente. Sem vaga, o vínculo é recusado (409); sem resposta da Xkey, também (503).
 *
 * Consulta: POST saxweb_app/open_finance_licenca { cnpj, titular, conta, documentos } na Xkey (saxwebv2) →
 * { grupo, limite, em_uso_xkey, em_uso, pendentes, sem_acesso }. conta = a que está sendo ligada (não conta contra ela
 * mesma); documentos = CNPJs das filiais do grupo. em_uso_xkey = só as cadastradas pela API do Xkey Chamados. Com
 * sem_acesso (a TecnoSpeed não reconhece um dos CNPJs) ou sem em_uso (Xkey sem esta versão), vale o maior entre o total
 * da Xkey e as contas com o Open Finance ligado neste banco.
 * Sem token: a rota é só da API do SaxWeb e confere que o CNPJ tem o SaxWeb habilitado. O token do Open Finance
 * (Habilitações > SAX - OpenFinance) é só dos aplicativos de terceiros no api/open_finance/* do Xkey Chamados: o ERP
 * nunca o pede nem o envia.
 */
const contasMovimento = require('../../models/financeiro/contas_movimento');
const Filial = require('../../models/parametro/empresa');
const bancoEmpresa = require('../../utils/banco_empresa');
const agenciaBancaria = require('../../utils/agencia_bancaria');
const { limpar: limparDocumento } = require('../../utils/documentos');
const loginXkey = require('../geral/login_xkey');

class ErroLicenca extends Error {
	constructor(mensagem, status) {
		super(mensagem);
		this.status = status;
	}
}

// A Xkey confere conta a conta na TecnoSpeed
const TEMPO_LIMITE_MS = 60000;

const MSG_SEM_RESPOSTA = 'Não foi possível conferir na MaestriaTech a quantidade de contas do Open Finance contratada. Tente novamente em instantes; se continuar, fale com o suporte.';

/** Grupo da licença: raiz do CNPJ (8 primeiros) ou o CPF inteiro; '' se não for CNPJ nem CPF. */
function grupo(documento) {
	const d = limparDocumento(documento || '');
	if (d.length === 14) return d.slice(0, 8);
	return d.length === 11 ? d : '';
}

const simulado = () => String(bancoEmpresa.config('OPEN_FINANCE_SIMULADO') || '').toUpperCase() === 'S';

/** Contas deste banco com o Open Finance ligado e titular no grupo (a conta que está sendo ligada fica de fora). */
async function emUsoNoErp(grupoLicenca, contaAtual) {
	const contas = await contasMovimento.findAll({ where: { open_finance: true }, attributes: ['codigo', 'filial'], raw: true });
	const outras = contas.filter((c) => Number(c.codigo) !== Number(contaAtual));
	if (!outras.length) return 0;
	const codigos = [...new Set(outras.map((c) => c.filial))];
	const lista = await Filial.findAll({ where: { codigo: codigos }, attributes: ['codigo', 'cnpj'], raw: true });
	const grupoDaFilial = new Map(lista.map((f) => [Number(f.codigo), grupo(f.cnpj)]));
	return outras.filter((c) => grupoDaFilial.get(Number(c.filial)) === grupoLicenca).length;
}

/** A conta que está sendo ligada, como a TecnoSpeed a conhece, e os CNPJs das filiais do grupo. */
async function dadosDaConsulta(grupoLicenca, contaAtual) {
	const [linha] = contaAtual ? await contasMovimento.findAll({ where: { codigo: contaAtual }, attributes: ['codigo', 'banco', 'agencia', 'conta', 'openfinance_hash'], raw: true }) : [];
	const filiais = await Filial.findAll({ attributes: ['codigo', 'cnpj'], raw: true });
	const conta = { hash: '', banco: '', agencia: '', conta: '' };
	if (linha) {
		conta.hash = String(linha.openfinance_hash || '').trim();
		conta.banco = agenciaBancaria.codigoBanco(linha.banco) || '';
		conta.agencia = agenciaBancaria.agencia(linha.agencia, linha.banco).numero || '';
		conta.conta = agenciaBancaria.conta(linha.conta).numero || '';
	}
	return { conta, documentos: [...new Set(filiais.map((f) => limparDocumento(f.cnpj || '')).filter((d) => d && grupo(d) === grupoLicenca))] };
}

async function consultarXkey(empresa, titular, dados) {
	const url = loginXkey.urlXkey('open_finance_licenca', 'XKEY_OPEN_FINANCE_LICENCA_URL');
	let r;
	try {
		r = await loginXkey.postarXkey(url, { cnpj: empresa.cnpj, titular, ...dados }, TEMPO_LIMITE_MS);
	} catch (erro) {
		throw new ErroLicenca(MSG_SEM_RESPOSTA, 503);
	}
	if (r.status === 401 || r.status === 404) {
		throw new ErroLicenca('A MaestriaTech não reconheceu esta empresa para conferir a licença do Open Finance. Fale com o suporte.', 503);
	}
	if (!r.ok || !r.json || typeof r.json.limite === 'undefined') throw new ErroLicenca(MSG_SEM_RESPOSTA, 503);
	return {
		limite: Number(r.json.limite) || 0,
		emUsoXkey: Number(r.json.em_uso_xkey) || 0,
		emUso: typeof r.json.em_uso === 'undefined' ? null : Number(r.json.em_uso) || 0,
		pendentes: Number(r.json.pendentes) || 0,
		semAcesso: r.json.sem_acesso === true,
	};
}

/**
 * Confere se cabe mais uma conta do titular. Devolve { limite, emUso } (emUso sem a conta atual) ou lança ErroLicenca
 * (409 sem vaga ou sem habilitação; 503 sem a Xkey). Ambiente simulado e banco único (demo) não conferem.
 */
async function conferirVaga({ titular, contaAtual = null }) {
	const empresa = bancoEmpresa.atual();
	if (simulado() || !empresa || !empresa.cnpj) return { conferida: false };
	const grupoLicenca = grupo(titular) || grupo(empresa.cnpj);
	const dados = await dadosDaConsulta(grupoLicenca, contaAtual);
	const { limite, emUsoXkey, emUso: total, pendentes, semAcesso } = await consultarXkey(empresa, limparDocumento(titular || '') || empresa.cnpj, dados);
	const emUso = total !== null && !semAcesso ? total : Math.max(total || 0, emUsoXkey + await emUsoNoErp(grupoLicenca, contaAtual));
	if (limite <= 0) {
		throw new ErroLicenca('Esta empresa não tem o MaestriaTech - OpenFinance habilitado na MaestriaTech (ou está sem a quantidade de contas). Fale com a MaestriaTech para contratar.', 409);
	}
	if (emUso >= limite) {
		throw new ErroLicenca(`Limite de contas do Open Finance atingido: ${emUso} em uso de ${limite} contratada(s) (matriz e filiais somadas)${pendentes ? `, sendo ${pendentes} ainda sem a autorização concluída no banco` : ''}. ${pendentes
			? 'Conclua a autorização das pendentes ou peça à MaestriaTech para desligar as que não vai usar.'
			: 'Para ligar outra conta, fale com a MaestriaTech para desligar uma que não usa mais ou aumentar a quantidade.'}`, 409);
	}
	return { conferida: true, limite, emUso };
}

module.exports = { conferirVaga, grupo, ErroLicenca };
