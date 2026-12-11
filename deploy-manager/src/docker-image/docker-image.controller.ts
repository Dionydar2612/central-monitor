import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DeleteImageDto } from './dto/delete-image.dto';
import { DockerImageService } from './docker-image.service';
import { Page } from '../auth/decorators/page.decorator';

@Page('images')
@Controller('docker-images')
export class DockerImageController {
  constructor(private dockerImageService: DockerImageService) {}

  @Get(':targetId')
  list(@CurrentUser() user: any, @Param('targetId') targetId: string) {
    return this.dockerImageService.listImages(user.sub, Number(targetId));
  }

  @Post(':targetId/delete')
  delete(
    @CurrentUser() user: any,
    @Param('targetId') targetId: string,
    @Body() dto: DeleteImageDto,
  ) {
    return this.dockerImageService.deleteImage(
      user.sub,
      Number(targetId),
      dto.repository,
      dto.tag,
      dto.cmTicket,
    );
  }
}
