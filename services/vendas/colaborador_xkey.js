const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const roteiro = require('../ppcp/roteiro');
const loginXkey = require('../geral/login_xkey');

/*
 * Vínculo do colaborador (cad_vend.XKEY_USUARIO_ID) com o usuário da Xkey (saxwebv2), usado no login pelo e-mail e
 * senha da Xkey. A lista de usuários vem da Xkey (os ligados ao CNPJ da empresa); o mesmo usuário não fica em dois
 * colaboradores (índice único). Usado no Cadastro de colaboradores (inclusão, onde é obrigatório com "Acesso ao
 * sistema") e em Mais ações > Usuário Xkey. Sem a coluna (script_cad_vend_xkey_usuario.sql) o vínculo fica indisponível.
 */

const MSG_SEM_COLUNA = 'O vínculo com o usuário da MaestriaTech ainda não está disponível nesta base (falta atualizar o banco de dados).';
const MSG_SEM_CNPJ = 'O vínculo com a MaestriaTech precisa do login com o CNPJ da empresa.';

class ErroVinculo extends Error {
	constructor(status, message, erros) {
		super(message);
		this.status = status;
		if (erros) this.erros = erros;
	}
}

const disponivel = () => roteiro.temColuna(`${bancoEmpresa.banco('publico')}.cad_vend`, 'XKEY_USUARIO_ID');

const descricao = (u) => (u ? `${u.nome || u.email}${u.email ? ` <${u.email}>` : ''} (id ${u.id})` : '');

/** Id informado pela tela: 0 sem vínculo; null quando inválido. */
function idInformado(bruto) {
	if (bruto === null || bruto === undefined || bruto === '') return 0;
	const id = Number.parseInt(bruto, 10);
	return Number.isInteger(id) && id >= 0 && String(bruto).trim() === String(id) ? id : null;
}

function vinculos() {
	return publico.query('SELECT CODIGO codigo, NOME nome, APELIDO apelido, XKEY_USUARIO_ID xkey FROM cad_vend WHERE XKEY_USUARIO_ID IS NOT NULL AND XKEY_USUARIO_ID <> 0',
		{ type: QueryTypes.SELECT });
}

const apelidoDe = (v) => String(v.apelido || v.nome || '').trim();

/** Usuários da Xkey do CNPJ, com o colaborador já vinculado a cada um: [{ id, nome, email, colaborador: { codigo, apelido } | null }]. */
async function usuarios(cnpj, lista = null) {
	const porUsuario = new Map((lista || await vinculos()).map((v) => [Number(v.xkey), v]));
	return (await loginXkey.usuariosDoCnpj(cnpj)).map((u) => {
		const v = porUsuario.get(u.id);
		return { ...u, colaborador: v ? { codigo: Number(v.codigo), apelido: apelidoDe(v) } : null };
	});
}

/**
 * Confere o usuário da Xkey escolhido para o colaborador `codigo` (0 na inclusão): ligado ao CNPJ na Xkey e não
 * vinculado a outro colaborador. Devolve o usuário { id, nome, email } ou lança ErroVinculo (409 / 422).
 */
async function conferir(cnpj, id, codigo = 0, lista = null) {
	if (!cnpj) throw new ErroVinculo(422, MSG_SEM_CNPJ);
	const outro = (lista || await vinculos()).find((v) => Number(v.xkey) === id && Number(v.codigo) !== Number(codigo));
	if (outro) {
		throw new ErroVinculo(409, `Este usuário da MaestriaTech já está vinculado ao colaborador ${apelidoDe(outro)} (código ${outro.codigo}). Tire o vínculo de lá antes.`);
	}
	const usuario = (await loginXkey.usuariosDoCnpj(cnpj)).find((u) => u.id === id);
	if (!usuario) {
		throw new ErroVinculo(422, 'Usuário da MaestriaTech não encontrado nesta empresa.', ['Usuário MaestriaTech: o usuário não está ligado ao CNPJ desta empresa na Xkey.']);
	}
	return usuario;
}

const duplicado = (erro) => /Duplicate entry/i.test(String((erro && erro.original && erro.original.sqlMessage) || (erro && erro.message) || ''));

module.exports = { MSG_SEM_COLUNA, MSG_SEM_CNPJ, ErroVinculo, disponivel, descricao, idInformado, vinculos, usuarios, conferir, duplicado };
